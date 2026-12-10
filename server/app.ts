import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import {
  attachUser,
  clearSession,
  createSession,
  hashPassword,
  requireAuth,
  requireRole,
  verifyPassword,
} from './auth.ts';
import { getDataDir, getDb, getDbPath } from './db.ts';
import { buildCsv, buildXlsxBuffer, getExportRows, type ExportDataset } from './exports.ts';
import {
  checkCoachConflict,
  generateReferenceCode,
  getBatchCapacity,
  releaseExpiredHolds,
  syncBatchStatus,
} from './holds.ts';
import { sendAutomatedEmail } from './notifications.ts';
import {
  CLUB_TIMEZONE,
  addDaysYmd,
  addMinutesIso,
  formatMonctonDateTime,
  getMonctonTodayYmd,
  getMonctonTzAbbr,
  nowIso,
  timesOverlap,
} from './time.ts';

const ALLOWED_RECEIPT_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.svg']);

function createUploadMiddleware() {
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, path.join(getDataDir(), 'uploads'));
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      const safeExt = ALLOWED_RECEIPT_EXT.has(ext) ? ext : '.bin';
      cb(null, `receipt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
    },
  });

  return multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!ALLOWED_RECEIPT_EXT.has(ext)) {
        cb(new Error('Only PNG, JPG, WEBP, SVG, or PDF receipts are accepted'));
        return;
      }
      cb(null, true);
    },
  });
}

const STANDARD_DAILY_SLOTS = [
  { start: '09:00', end: '10:00' },
  { start: '10:30', end: '11:30' },
  { start: '13:30', end: '14:30' },
  { start: '15:00', end: '16:00' },
  { start: '16:30', end: '17:30' },
  { start: '18:00', end: '19:00' },
  { start: '19:30', end: '20:30' },
];

export function createApp() {
  const app = express();
  const upload = createUploadMiddleware();

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(attachUser);

  // Serve uploaded receipts (authenticated parent who owns it OR admin/coach)
  app.get('/uploads/:filename', requireAuth, (req, res) => {
    const filename = path.basename(String(req.params.filename));
    const filePath = path.join(getDataDir(), 'uploads', filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Receipt not found' });
      return;
    }
    if (req.user!.role === 'parent') {
      const db = getDb();
      const owns = db
        .prepare(
          `SELECT pay.id FROM payments pay
           JOIN registrations r ON r.id = pay.registration_id
           WHERE pay.receipt_filename = ? AND r.parent_user_id = ?`
        )
        .get(filename, req.user!.id);
      if (!owns) {
        res.status(403).json({ error: 'Not authorized to view this receipt' });
        return;
      }
    }
    res.sendFile(filePath);
  });

  // Static public images
  app.use('/images', express.static(path.resolve(process.cwd(), 'public', 'images')));

  // =========================================================================
  // AUTH ROUTES
  // =========================================================================
  app.get('/api/auth/me', (req, res) => {
    res.json({
      user: req.user || null,
      timezone: CLUB_TIMEZONE,
      tzAbbr: getMonctonTzAbbr(),
      todayYmd: getMonctonTodayYmd(),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const { email, password, full_name, phone, accept_policy } = req.body || {};
    if (!email || !password || !full_name) {
      res.status(400).json({ error: 'Full name, email, and password are required' });
      return;
    }
    if (String(password).length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }
    const db = getDb();
    const normalizedEmail = String(email).trim().toLowerCase();
    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
    if (exists) {
      res.status(409).json({ error: 'An account with that email already exists' });
      return;
    }

    const ts = nowIso();
    const info = db
      .prepare(
        `INSERT INTO users (email, password_hash, full_name, phone, role, coach_id, created_at)
         VALUES (?, ?, ?, ?, 'parent', NULL, ?)`
      )
      .run(normalizedEmail, hashPassword(String(password)), String(full_name).trim(), String(phone || '').trim(), ts);

    const userId = Number(info.lastInsertRowid);
    if (accept_policy) {
      const settings = db.prepare('SELECT policy_version FROM club_settings WHERE id = 1').get() as {
        policy_version: string;
      };
      db.prepare(
        `INSERT INTO policy_acceptances (user_id, registration_id, policy_version, accepted_at, ip_address, user_agent)
         VALUES (?, NULL, ?, ?, ?, ?)`
      ).run(userId, settings.policy_version, ts, req.ip || '127.0.0.1', String(req.headers['user-agent'] || 'web'));
    }

    createSession(userId, res);
    res.status(201).json({
      user: {
        id: userId,
        email: normalizedEmail,
        full_name: String(full_name).trim(),
        phone: String(phone || '').trim(),
        role: 'parent',
        coach_id: null,
      },
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT id, email, password_hash, full_name, phone, role, coach_id FROM users WHERE email = ?')
      .get(String(email).trim().toLowerCase()) as
      | {
          id: number;
          email: string;
          password_hash: string;
          full_name: string;
          phone: string;
          role: 'admin' | 'coach' | 'parent';
          coach_id: number | null;
        }
      | undefined;

    if (!row || !verifyPassword(String(password), row.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    createSession(row.id, res);
    res.json({
      user: {
        id: row.id,
        email: row.email,
        full_name: row.full_name,
        phone: row.phone,
        role: row.role,
        coach_id: row.coach_id,
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSession(req, res);
    res.json({ ok: true });
  });

  // =========================================================================
  // PUBLIC WEBSITE API
  // =========================================================================
  app.get('/api/public/overview', (_req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const settings = db.prepare('SELECT * FROM club_settings WHERE id = 1').get();
    const coaches = db.prepare('SELECT * FROM coaches WHERE active = 1 ORDER BY id ASC').all();
    const programs = db.prepare('SELECT * FROM programs WHERE active = 1 ORDER BY id ASC').all();
    const rawBatches = db
      .prepare(
        `SELECT b.*, p.name AS program_name, p.category AS program_category,
                p.allow_installments, p.installment_count, p.sessions_included,
                lc.full_name AS lead_coach_name, ac.full_name AS assistant_coach_name
         FROM batches b
         JOIN programs p ON p.id = b.program_id
         JOIN coaches lc ON lc.id = b.lead_coach_id
         LEFT JOIN coaches ac ON ac.id = b.assistant_coach_id
         WHERE b.status != 'archived'
         ORDER BY b.start_date ASC, b.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const batches = rawBatches.map((b) => ({
      ...b,
      capacity: getBatchCapacity(Number(b.id)),
    }));

    const achievements = db.prepare('SELECT * FROM achievements ORDER BY year DESC, id DESC').all();
    const news = db
      .prepare('SELECT * FROM news_posts WHERE published = 1 ORDER BY published_date DESC, id DESC')
      .all();

    res.json({
      settings,
      coaches,
      programs,
      batches,
      achievements,
      news,
      timezone: CLUB_TIMEZONE,
      tzAbbr: getMonctonTzAbbr(),
      todayYmd: getMonctonTodayYmd(),
    });
  });

  app.get('/api/public/coach-slots', (req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const coachId = Number(req.query.coachId);
    const dateYmd = String(req.query.date || getMonctonTodayYmd());
    if (!coachId) {
      res.status(400).json({ error: 'coachId is required' });
      return;
    }

    const coach = db.prepare('SELECT id, full_name, hourly_rate_cad FROM coaches WHERE id = ? AND active = 1').get(coachId) as
      | { id: number; full_name: string; hourly_rate_cad: number }
      | undefined;
    if (!coach) {
      res.status(404).json({ error: 'Coach not found' });
      return;
    }

    const now = nowIso();
    const bookings = db
      .prepare(
        `SELECT id, start_time, end_time, booking_type, status
         FROM bookings
         WHERE coach_id = ? AND session_date = ?
           AND (status = 'confirmed' OR (status = 'hold' AND (hold_expires_at IS NULL OR hold_expires_at > ?)))`
      )
      .all(coachId, dateYmd, now) as Array<{
      id: number;
      start_time: string;
      end_time: string;
      booking_type: string;
      status: string;
    }>;

    const blocks = db
      .prepare('SELECT id, start_time, end_time, reason FROM coach_blocks WHERE coach_id = ? AND block_date = ?')
      .all(coachId, dateYmd) as Array<{
      id: number;
      start_time: string;
      end_time: string;
      reason: string;
    }>;

    const slots = STANDARD_DAILY_SLOTS.map((slot) => {
      const block = blocks.find((b) => timesOverlap(slot.start, slot.end, b.start_time, b.end_time));
      if (block) {
        return {
          ...slot,
          available: false,
          state: 'blocked',
          note: block.reason,
        };
      }
      const booking = bookings.find((bk) => timesOverlap(slot.start, slot.end, bk.start_time, bk.end_time));
      if (booking) {
        return {
          ...slot,
          available: false,
          state: booking.status === 'hold' ? 'held' : 'booked',
          note: booking.booking_type === 'group' ? 'Group coaching batch' : 'Reserved private session',
        };
      }
      return {
        ...slot,
        available: true,
        state: 'open',
        note: 'Available',
      };
    });

    res.json({
      coach,
      date: dateYmd,
      timezone: CLUB_TIMEZONE,
      tzAbbr: getMonctonTzAbbr(),
      slots,
    });
  });

  // Direct Public Registration & Booking (no Parent Portal login required)
  app.post('/api/public/register', (req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const {
      full_name,
      email,
      phone,
      skill_level,
      program_id,
      batch_id,
      coach_id,
      payment_plan,
      accept_policy,
      notes,
      session_date,
      start_time,
      end_time,
      court_name,
    } = req.body || {};

    if (!full_name || !email || !program_id) {
      res.status(400).json({ error: 'Player name, email, and training program are required' });
      return;
    }
    if (!accept_policy) {
      res.status(400).json({ error: 'You must accept the Payment, Cancellation, and Refund Policies to register' });
      return;
    }

    const program = db.prepare('SELECT * FROM programs WHERE id = ? AND active = 1').get(Number(program_id)) as
      | {
          id: number;
          name: string;
          category: string;
          sessions_included: number;
          fee_cad: number;
          allow_installments: number;
          installment_count: number;
        }
      | undefined;
    if (!program) {
      res.status(404).json({ error: 'Program not found' });
      return;
    }

    const settings = db.prepare('SELECT * FROM club_settings WHERE id = 1').get() as {
      hold_minutes: number;
      policy_version: string;
      interac_email: string;
    };

    const normalizedEmail = String(email).trim().toLowerCase();
    const cleanName = String(full_name).trim();
    const cleanPhone = String(phone || '').trim();
    const cleanSkill = String(skill_level || 'Intermediate').trim();
    const chosenPlan: 'full' | 'installment' =
      payment_plan === 'installment' && program.allow_installments ? 'installment' : 'full';

    db.exec('BEGIN IMMEDIATE');
    try {
      const ts = nowIso();
      let userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail) as { id: number } | undefined;
      let userId: number;
      if (!userRow) {
        const uInfo = db
          .prepare(
            `INSERT INTO users (email, password_hash, full_name, phone, role, coach_id, created_at)
             VALUES (?, ?, ?, ?, 'parent', NULL, ?)`
          )
          .run(normalizedEmail, hashPassword(Math.random().toString(36).slice(2) + 'Ph!2026'), cleanName, cleanPhone, ts);
        userId = Number(uInfo.lastInsertRowid);
      } else {
        userId = userRow.id;
      }

      let studentRow = db
        .prepare('SELECT id FROM students WHERE parent_user_id = ? AND LOWER(full_name) = LOWER(?)')
        .get(userId, cleanName) as { id: number } | undefined;
      let studentId: number;
      if (!studentRow) {
        const sInfo = db
          .prepare(
            `INSERT INTO students (parent_user_id, full_name, date_of_birth, skill_level, racket_hand, medical_notes, emergency_contact, created_at)
             VALUES (?, ?, '2000-01-01', ?, 'Right', '', ?, ?)`
          )
          .run(userId, cleanName, cleanSkill, cleanPhone, ts);
        studentId = Number(sInfo.lastInsertRowid);
      } else {
        studentId = studentRow.id;
      }

      let resolvedCoachId: number | null = coach_id ? Number(coach_id) : null;
      let resolvedBatchId: number | null = batch_id ? Number(batch_id) : null;
      let totalFee = program.fee_cad;
      let regStatus: 'hold' | 'waitlisted' = 'hold';
      let waitlistPos: number | null = null;
      let holdExpiresAt: string | null = addMinutesIso(settings.hold_minutes);

      if (program.category !== 'individual') {
        if (!resolvedBatchId) {
          throw Object.assign(new Error('Please select a season batch for this group program'), { status: 400 });
        }
        const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(resolvedBatchId) as
          | { id: number; lead_coach_id: number; fee_cad: number }
          | undefined;
        if (!batch) {
          throw Object.assign(new Error('Batch not found'), { status: 404 });
        }
        resolvedCoachId = batch.lead_coach_id;
        totalFee = batch.fee_cad;

        const cap = getBatchCapacity(batch.id);
        if (cap.is_full) {
          regStatus = 'waitlisted';
          holdExpiresAt = null;
          const maxPos = db
            .prepare(
              `SELECT COALESCE(MAX(waitlist_position), 0) as m FROM registrations WHERE batch_id = ? AND status = 'waitlisted'`
            )
            .get(batch.id) as { m: number };
          waitlistPos = Number(maxPos.m) + 1;
        }
      } else {
        if (!resolvedCoachId) {
          throw Object.assign(new Error('Please select a coach for individual training'), { status: 400 });
        }
        if (session_date && start_time && end_time) {
          const conflict = checkCoachConflict({
            coachId: resolvedCoachId,
            sessionDate: String(session_date),
            startTime: String(start_time),
            endTime: String(end_time),
          });
          if (conflict.conflict) {
            throw Object.assign(new Error(conflict.reason || 'Coach slot conflict'), { status: 409 });
          }
        }
      }

      const refCode = generateReferenceCode();
      const regInfo = db
        .prepare(
          `INSERT INTO registrations (
            reference_code, parent_user_id, student_id, program_id, batch_id, coach_id,
            total_fee_cad, payment_plan, sessions_total, sessions_remaining, status,
            hold_expires_at, waitlist_position, policy_version_accepted, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          refCode,
          userId,
          studentId,
          program.id,
          resolvedBatchId,
          resolvedCoachId,
          totalFee,
          chosenPlan,
          program.sessions_included,
          program.sessions_included,
          regStatus,
          holdExpiresAt,
          waitlistPos,
          settings.policy_version,
          String(notes || '').trim(),
          ts,
          ts
        );
      const regId = Number(regInfo.lastInsertRowid);

      db.prepare(
        `INSERT INTO policy_acceptances (user_id, registration_id, policy_version, accepted_at, ip_address, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(userId, regId, settings.policy_version, ts, req.ip || '127.0.0.1', String(req.headers['user-agent'] || 'web'));

      const todayYmd = getMonctonTodayYmd();
      if (regStatus === 'hold') {
        const count = chosenPlan === 'installment' ? Math.max(2, program.installment_count) : 1;
        const basePart = Math.floor((totalFee / count) * 100) / 100;
        for (let i = 1; i <= count; i++) {
          const amt = i === count ? Number((totalFee - basePart * (count - 1)).toFixed(2)) : basePart;
          const due = i === 1 ? todayYmd : addDaysYmd(todayYmd, (i - 1) * 42);
          db.prepare(
            `INSERT INTO payments (
              registration_id, installment_number, total_installments, amount_cad, due_date, status, created_at
            ) VALUES (?, ?, ?, ?, ?, 'unpaid', ?)`
          ).run(regId, i, count, amt, due, ts);
        }

        if (program.category === 'individual' && resolvedCoachId && session_date && start_time && end_time) {
          db.prepare(
            `INSERT INTO bookings (
              registration_id, coach_id, student_id, batch_id, booking_type, court_name,
              session_date, start_time, end_time, status, hold_expires_at, notes, created_at
            ) VALUES (?, ?, ?, NULL, 'individual', ?, ?, ?, ?, 'hold', ?, ?, ?)`
          ).run(
            regId,
            resolvedCoachId,
            studentId,
            String(court_name || 'Court 3'),
            String(session_date),
            String(start_time),
            String(end_time),
            holdExpiresAt,
            String(notes || 'Initial 1-on-1 coaching session'),
            ts
          );
        }
      }

      if (resolvedBatchId) {
        syncBatchStatus(resolvedBatchId);
      }
      db.exec('COMMIT');

      if (regStatus === 'waitlisted') {
        sendAutomatedEmail({
          recipientEmail: normalizedEmail,
          recipientName: cleanName,
          eventType: 'waitlist_joined',
          subject: `Waitlist #${waitlistPos} confirmed — ${refCode}`,
          bodyText: `${cleanName} has been placed at #${waitlistPos} on the waitlist for ${program.name}. No payment is due until a spot opens and you are promoted.`,
          relatedRef: refCode,
        });
      } else {
        const firstPay = db
          .prepare('SELECT amount_cad FROM payments WHERE registration_id = ? AND installment_number = 1')
          .get(regId) as { amount_cad: number };
        sendAutomatedEmail({
          recipientEmail: normalizedEmail,
          recipientName: cleanName,
          eventType: 'hold_created',
          subject: `${settings.hold_minutes}-minute seat hold active — ${refCode}`,
          bodyText: `We are holding a spot for ${cleanName} in ${program.name} until ${formatMonctonDateTime(holdExpiresAt!)}. Scan our QR Ph code to pay ₱${firstPay.amount_cad.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP referencing ${refCode} and upload your receipt to confirm.`,
          relatedRef: refCode,
        });
      }

      const createdReg = db.prepare('SELECT * FROM registrations WHERE id = ?').get(regId);
      const createdPayments = db
        .prepare('SELECT * FROM payments WHERE registration_id = ? ORDER BY installment_number ASC')
        .all(regId);
      res.status(201).json({ registration: createdReg, payments: createdPayments, email: normalizedEmail });
    } catch (err) {
      db.exec('ROLLBACK');
      const e = err as Error & { status?: number };
      res.status(e.status || 500).json({ error: e.message || 'Registration failed' });
    }
  });

  // Lookup an existing registration by reference code + email to view QR Ph & upload receipts
  app.post('/api/public/lookup', (req, res) => {
    releaseExpiredHolds();
    const { reference_code, email } = req.body || {};
    if (!reference_code || !email) {
      res.status(400).json({ error: 'Reference code and email address are required' });
      return;
    }
    const db = getDb();
    const reg = db
      .prepare(
        `SELECT r.*, s.full_name AS student_name, p.name AS program_name, u.email AS contact_email,
                b.name AS batch_name, c.full_name AS coach_name
         FROM registrations r
         JOIN students s ON s.id = r.student_id
         JOIN programs p ON p.id = r.program_id
         JOIN users u ON u.id = r.parent_user_id
         LEFT JOIN batches b ON b.id = r.batch_id
         LEFT JOIN coaches c ON c.id = r.coach_id
         WHERE UPPER(r.reference_code) = UPPER(?) AND LOWER(u.email) = LOWER(?)`
      )
      .get(String(reference_code).trim(), String(email).trim()) as Record<string, unknown> | undefined;

    if (!reg) {
      res.status(404).json({ error: 'No booking found matching that reference code and email' });
      return;
    }
    const payments = db
      .prepare('SELECT * FROM payments WHERE registration_id = ? ORDER BY installment_number ASC')
      .all(Number(reg.id));
    res.json({ registration: reg, payments, email: String(reg.contact_email) });
  });

  // Public receipt upload authenticated by matching reference_code + email
  app.post('/api/public/payments/:id/receipt', upload.single('receipt'), (req, res) => {
    const paymentId = Number(req.params.id);
    const interacReference = String(req.body?.interac_reference || '').trim();
    const refCode = String(req.body?.reference_code || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();

    if (!req.file) {
      res.status(400).json({ error: 'A receipt image or PDF file upload is mandatory' });
      return;
    }
    if (!interacReference) {
      res.status(400).json({ error: 'QR Ph / InstaPay reference number is required' });
      return;
    }

    const db = getDb();
    const payment = db
      .prepare(
        `SELECT pay.*, r.reference_code, r.status AS reg_status,
                s.full_name AS student_name, p.name AS program_name,
                u.email AS parent_email, u.full_name AS parent_name
         FROM payments pay
         JOIN registrations r ON r.id = pay.registration_id
         JOIN students s ON s.id = r.student_id
         JOIN programs p ON p.id = r.program_id
         JOIN users u ON u.id = r.parent_user_id
         WHERE pay.id = ?`
      )
      .get(paymentId) as
      | {
          id: number;
          registration_id: number;
          amount_cad: number;
          reference_code: string;
          reg_status: string;
          student_name: string;
          program_name: string;
          parent_email: string;
          parent_name: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment record not found' });
      return;
    }
    if (
      payment.reference_code.toUpperCase() !== refCode.toUpperCase() ||
      payment.parent_email.toLowerCase() !== email
    ) {
      res.status(403).json({ error: 'Reference code and email do not match this payment' });
      return;
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE payments
       SET interac_reference = ?, receipt_filename = ?, receipt_original_name = ?,
           receipt_uploaded_at = ?, status = 'pending_verification', rejection_reason = ''
       WHERE id = ?`
    ).run(interacReference, req.file.filename, req.file.originalname, ts, paymentId);

    if (payment.reg_status === 'hold' || payment.reg_status === 'pending_payment') {
      db.prepare(
        `UPDATE registrations
         SET status = 'pending_verification', hold_expires_at = NULL, updated_at = ?
         WHERE id = ?`
      ).run(ts, payment.registration_id);
      db.prepare(
        `UPDATE bookings SET hold_expires_at = NULL WHERE registration_id = ? AND status = 'hold'`
      ).run(payment.registration_id);
    }

    sendAutomatedEmail({
      recipientEmail: payment.parent_email,
      recipientName: payment.parent_name,
      eventType: 'receipt_uploaded',
      subject: `QR Ph receipt received — ${payment.reference_code}`,
      bodyText: `We received your QR Ph payment receipt (${interacReference}, ₱${payment.amount_cad.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP) for ${payment.student_name} (${payment.program_name}). Your seat is locked while our administrator completes manual verification.`,
      relatedRef: payment.reference_code,
    });

    res.json({
      payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId),
      registration: db.prepare('SELECT * FROM registrations WHERE id = ?').get(payment.registration_id),
    });
  });

  app.post('/api/public/contact', (req, res) => {
    const { full_name, email, phone, topic, message } = req.body || {};
    if (!full_name || !email || !message) {
      res.status(400).json({ error: 'Name, email, and message are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO contact_inquiries (full_name, email, phone, topic, message, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'new', ?)`
      )
      .run(
        String(full_name).trim(),
        String(email).trim(),
        String(phone || '').trim(),
        String(topic || 'General Inquiry').trim(),
        String(message).trim(),
        nowIso()
      );
    res.status(201).json({ id: Number(info.lastInsertRowid), ok: true });
  });

  // =========================================================================
  // PARENT & MULTI-CHILD ACCOUNT API
  // =========================================================================
  app.get('/api/parent/students', requireAuth, (req, res) => {
    const db = getDb();
    const rows =
      req.user!.role === 'admin'
        ? db.prepare('SELECT * FROM students ORDER BY id DESC').all()
        : db.prepare('SELECT * FROM students WHERE parent_user_id = ? ORDER BY id ASC').all(req.user!.id);
    res.json({ students: rows });
  });

  app.post('/api/parent/students', requireAuth, (req, res) => {
    const { full_name, date_of_birth, skill_level, racket_hand, medical_notes, emergency_contact } = req.body || {};
    if (!full_name || !date_of_birth || !skill_level) {
      res.status(400).json({ error: 'Student name, date of birth, and skill level are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO students (parent_user_id, full_name, date_of_birth, skill_level, racket_hand, medical_notes, emergency_contact, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user!.id,
        String(full_name).trim(),
        String(date_of_birth).trim(),
        String(skill_level).trim(),
        String(racket_hand || 'Right').trim(),
        String(medical_notes || '').trim(),
        String(emergency_contact || '').trim(),
        nowIso()
      );
    const created = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ student: created });
  });

  app.put('/api/parent/students/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id) as
      | { id: number; parent_user_id: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (req.user!.role !== 'admin' && existing.parent_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Not authorized' });
      return;
    }
    const { full_name, date_of_birth, skill_level, racket_hand, medical_notes, emergency_contact } = req.body || {};
    db.prepare(
      `UPDATE students
       SET full_name = ?, date_of_birth = ?, skill_level = ?, racket_hand = ?, medical_notes = ?, emergency_contact = ?
       WHERE id = ?`
    ).run(
      String(full_name || '').trim(),
      String(date_of_birth || '').trim(),
      String(skill_level || '').trim(),
      String(racket_hand || 'Right').trim(),
      String(medical_notes || '').trim(),
      String(emergency_contact || '').trim(),
      id
    );
    res.json({ student: db.prepare('SELECT * FROM students WHERE id = ?').get(id) });
  });

  app.get('/api/parent/dashboard', requireAuth, (req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const parentId = req.user!.id;
    const settings = db.prepare('SELECT * FROM club_settings WHERE id = 1').get();
    const students = db.prepare('SELECT * FROM students WHERE parent_user_id = ? ORDER BY id ASC').all(parentId);
    const registrations = db
      .prepare(
        `SELECT r.*, s.full_name AS student_name, p.name AS program_name, p.category AS program_category,
                b.name AS batch_name, b.season_name, b.day_of_week, b.start_time AS batch_start_time, b.end_time AS batch_end_time,
                c.full_name AS coach_name
         FROM registrations r
         JOIN students s ON s.id = r.student_id
         JOIN programs p ON p.id = r.program_id
         LEFT JOIN batches b ON b.id = r.batch_id
         LEFT JOIN coaches c ON c.id = r.coach_id
         WHERE r.parent_user_id = ?
         ORDER BY r.created_at DESC`
      )
      .all(parentId) as Array<Record<string, unknown>>;

    const regIds = registrations.map((r) => Number(r.id));
    const payments =
      regIds.length > 0
        ? db
            .prepare(
              `SELECT * FROM payments
               WHERE registration_id IN (${regIds.map(() => '?').join(',')})
               ORDER BY installment_number ASC`
            )
            .all(...regIds)
        : [];

    const bookings = db
      .prepare(
        `SELECT bk.*, c.full_name AS coach_name, s.full_name AS student_name, b.name AS batch_name
         FROM bookings bk
         JOIN coaches c ON c.id = bk.coach_id
         LEFT JOIN students s ON s.id = bk.student_id
         LEFT JOIN batches b ON b.id = bk.batch_id
         WHERE bk.student_id IN (SELECT id FROM students WHERE parent_user_id = ?)
            OR bk.registration_id IN (SELECT id FROM registrations WHERE parent_user_id = ?)
         ORDER BY bk.session_date ASC, bk.start_time ASC`
      )
      .all(parentId, parentId);

    const attendance = db
      .prepare(
        `SELECT a.*, s.full_name AS student_name, c.full_name AS coach_name, p.name AS program_name, r.reference_code
         FROM attendance_records a
         JOIN students s ON s.id = a.student_id
         JOIN coaches c ON c.id = a.coach_id
         JOIN registrations r ON r.id = a.registration_id
         JOIN programs p ON p.id = r.program_id
         WHERE s.parent_user_id = ?
         ORDER BY a.session_date DESC, a.id DESC`
      )
      .all(parentId);

    const policyAcceptances = db
      .prepare('SELECT * FROM policy_acceptances WHERE user_id = ? ORDER BY accepted_at DESC')
      .all(parentId);

    const notifications = db
      .prepare('SELECT * FROM email_notifications WHERE recipient_email = ? ORDER BY sent_at DESC LIMIT 20')
      .all(req.user!.email);

    res.json({
      settings,
      students,
      registrations,
      payments,
      bookings,
      attendance,
      policyAcceptances,
      notifications,
      timezone: CLUB_TIMEZONE,
      tzAbbr: getMonctonTzAbbr(),
    });
  });

  // =========================================================================
  // REGISTRATIONS, HOLDS, WAITLIST, INDIVIDUAL BOOKING & RECEIPT UPLOAD
  // =========================================================================
  app.post('/api/registrations', requireAuth, (req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const {
      student_id,
      program_id,
      batch_id,
      coach_id,
      payment_plan,
      accept_policy,
      notes,
      session_date,
      start_time,
      end_time,
      court_name,
    } = req.body || {};

    if (!accept_policy) {
      res.status(400).json({ error: 'You must accept the Payment, Cancellation, and Refund Policies to register' });
      return;
    }
    if (!student_id || !program_id) {
      res.status(400).json({ error: 'Student and training program are required' });
      return;
    }

    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(student_id)) as
      | { id: number; parent_user_id: number; full_name: string }
      | undefined;
    if (!student) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (req.user!.role !== 'admin' && student.parent_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Student does not belong to your account' });
      return;
    }

    const program = db.prepare('SELECT * FROM programs WHERE id = ? AND active = 1').get(Number(program_id)) as
      | {
          id: number;
          name: string;
          category: string;
          sessions_included: number;
          fee_cad: number;
          allow_installments: number;
          installment_count: number;
        }
      | undefined;
    if (!program) {
      res.status(404).json({ error: 'Program not found' });
      return;
    }

    const settings = db.prepare('SELECT * FROM club_settings WHERE id = 1').get() as {
      hold_minutes: number;
      policy_version: string;
      interac_email: string;
    };

    const chosenPlan: 'full' | 'installment' =
      payment_plan === 'installment' && program.allow_installments ? 'installment' : 'full';

    db.exec('BEGIN IMMEDIATE');
    try {
      let resolvedCoachId: number | null = coach_id ? Number(coach_id) : null;
      let resolvedBatchId: number | null = batch_id ? Number(batch_id) : null;
      let totalFee = program.fee_cad;
      let regStatus: 'hold' | 'waitlisted' = 'hold';
      let waitlistPos: number | null = null;
      let holdExpiresAt: string | null = addMinutesIso(settings.hold_minutes);

      if (program.category !== 'individual') {
        if (!resolvedBatchId) {
          throw Object.assign(new Error('Please select a season batch for this group program'), { status: 400 });
        }
        const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(resolvedBatchId) as
          | {
              id: number;
              name: string;
              lead_coach_id: number;
              fee_cad: number;
              max_capacity: number;
              status: string;
            }
          | undefined;
        if (!batch) {
          throw Object.assign(new Error('Batch not found'), { status: 404 });
        }
        resolvedCoachId = batch.lead_coach_id;
        totalFee = batch.fee_cad;

        const cap = getBatchCapacity(batch.id);
        if (cap.is_full) {
          regStatus = 'waitlisted';
          holdExpiresAt = null;
          const maxPos = db
            .prepare(
              `SELECT COALESCE(MAX(waitlist_position), 0) as m FROM registrations WHERE batch_id = ? AND status = 'waitlisted'`
            )
            .get(batch.id) as { m: number };
          waitlistPos = Number(maxPos.m) + 1;
        }
      } else {
        if (!resolvedCoachId) {
          throw Object.assign(new Error('Please select a coach for individual training'), { status: 400 });
        }
        // Check initial 1-on-1 slot conflict if date/time requested
        if (session_date && start_time && end_time) {
          const conflict = checkCoachConflict({
            coachId: resolvedCoachId,
            sessionDate: String(session_date),
            startTime: String(start_time),
            endTime: String(end_time),
          });
          if (conflict.conflict) {
            throw Object.assign(new Error(conflict.reason || 'Coach slot conflict'), { status: 409 });
          }
        }
      }

      const refCode = generateReferenceCode();
      const ts = nowIso();
      const regInfo = db
        .prepare(
          `INSERT INTO registrations (
            reference_code, parent_user_id, student_id, program_id, batch_id, coach_id,
            total_fee_cad, payment_plan, sessions_total, sessions_remaining, status,
            hold_expires_at, waitlist_position, policy_version_accepted, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          refCode,
          student.parent_user_id,
          student.id,
          program.id,
          resolvedBatchId,
          resolvedCoachId,
          totalFee,
          chosenPlan,
          program.sessions_included,
          program.sessions_included,
          regStatus,
          holdExpiresAt,
          waitlistPos,
          settings.policy_version,
          String(notes || '').trim(),
          ts,
          ts
        );
      const regId = Number(regInfo.lastInsertRowid);

      // Record policy acceptance audit entry
      db.prepare(
        `INSERT INTO policy_acceptances (user_id, registration_id, policy_version, accepted_at, ip_address, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        req.user!.id,
        regId,
        settings.policy_version,
        ts,
        req.ip || '127.0.0.1',
        String(req.headers['user-agent'] || 'web')
      );

      // Create payment / installment rows if not waitlisted
      const todayYmd = getMonctonTodayYmd();
      if (regStatus === 'hold') {
        const count = chosenPlan === 'installment' ? Math.max(2, program.installment_count) : 1;
        const basePart = Math.floor((totalFee / count) * 100) / 100;
        for (let i = 1; i <= count; i++) {
          const amt = i === count ? Number((totalFee - basePart * (count - 1)).toFixed(2)) : basePart;
          const due = i === 1 ? todayYmd : addDaysYmd(todayYmd, (i - 1) * 42);
          db.prepare(
            `INSERT INTO payments (
              registration_id, installment_number, total_installments, amount_cad, due_date, status, created_at
            ) VALUES (?, ?, ?, ?, ?, 'unpaid', ?)`
          ).run(regId, i, count, amt, due, ts);
        }

        // Create initial 1-on-1 booking hold if requested
        if (program.category === 'individual' && resolvedCoachId && session_date && start_time && end_time) {
          db.prepare(
            `INSERT INTO bookings (
              registration_id, coach_id, student_id, batch_id, booking_type, court_name,
              session_date, start_time, end_time, status, hold_expires_at, notes, created_at
            ) VALUES (?, ?, ?, NULL, 'individual', ?, ?, ?, ?, 'hold', ?, ?, ?)`
          ).run(
            regId,
            resolvedCoachId,
            student.id,
            String(court_name || 'Court 3'),
            String(session_date),
            String(start_time),
            String(end_time),
            holdExpiresAt,
            String(notes || 'Initial 1-on-1 coaching session'),
            ts
          );
        }
      }

      if (resolvedBatchId) {
        syncBatchStatus(resolvedBatchId);
      }

      db.exec('COMMIT');

      const parent = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(student.parent_user_id) as {
        email: string;
        full_name: string;
      };

      if (regStatus === 'waitlisted') {
        sendAutomatedEmail({
          recipientEmail: parent.email,
          recipientName: parent.full_name,
          eventType: 'waitlist_joined',
          subject: `Waitlist #${waitlistPos} confirmed — ${refCode}`,
          bodyText: `${student.full_name} has been placed at #${waitlistPos} on the waitlist for ${program.name}. No payment is due until a spot opens and you are promoted.`,
          relatedRef: refCode,
        });
      } else {
        const firstPay = db
          .prepare('SELECT amount_cad FROM payments WHERE registration_id = ? AND installment_number = 1')
          .get(regId) as { amount_cad: number };
        sendAutomatedEmail({
          recipientEmail: parent.email,
          recipientName: parent.full_name,
          eventType: 'hold_created',
          subject: `${settings.hold_minutes}-minute seat hold active — ${refCode}`,
          bodyText: `We are holding a spot for ${student.full_name} in ${program.name} until ${formatMonctonDateTime(holdExpiresAt!)}. Scan our QR Ph code to pay ₱${firstPay.amount_cad.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP referencing ${refCode} and upload your receipt to confirm.`,
          relatedRef: refCode,
        });
      }

      const createdReg = db.prepare('SELECT * FROM registrations WHERE id = ?').get(regId);
      const createdPayments = db
        .prepare('SELECT * FROM payments WHERE registration_id = ? ORDER BY installment_number ASC')
        .all(regId);
      res.status(201).json({ registration: createdReg, payments: createdPayments });
    } catch (err) {
      db.exec('ROLLBACK');
      const e = err as Error & { status?: number };
      res.status(e.status || 500).json({ error: e.message || 'Registration failed' });
    }
  });

  // Schedule a 1-on-1 booking against an existing confirmed individual package (or admin booking)
  app.post('/api/bookings', requireAuth, (req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const { registration_id, coach_id, student_id, session_date, start_time, end_time, court_name, notes } =
      req.body || {};

    if (!coach_id || !session_date || !start_time || !end_time) {
      res.status(400).json({ error: 'Coach, date, start time, and end time are required' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      let resolvedStudentId: number | null = student_id ? Number(student_id) : null;
      let resolvedRegId: number | null = registration_id ? Number(registration_id) : null;

      if (resolvedRegId) {
        const reg = db.prepare('SELECT * FROM registrations WHERE id = ?').get(resolvedRegId) as
          | {
              id: number;
              parent_user_id: number;
              student_id: number;
              status: string;
              sessions_remaining: number;
              reference_code: string;
            }
          | undefined;
        if (!reg) {
          throw Object.assign(new Error('Registration package not found'), { status: 404 });
        }
        if (req.user!.role !== 'admin' && reg.parent_user_id !== req.user!.id) {
          throw Object.assign(new Error('Not authorized to book against this package'), { status: 403 });
        }
        if (reg.status !== 'confirmed') {
          throw Object.assign(new Error('Package must be confirmed before scheduling additional sessions'), {
            status: 400,
          });
        }
        if (reg.sessions_remaining <= 0) {
          throw Object.assign(new Error('No remaining session credits on this package'), { status: 400 });
        }
        resolvedStudentId = reg.student_id;
      }

      const conflict = checkCoachConflict({
        coachId: Number(coach_id),
        sessionDate: String(session_date),
        startTime: String(start_time),
        endTime: String(end_time),
      });
      if (conflict.conflict) {
        throw Object.assign(new Error(conflict.reason || 'Coach slot conflict'), { status: 409 });
      }

      const info = db
        .prepare(
          `INSERT INTO bookings (
            registration_id, coach_id, student_id, batch_id, booking_type, court_name,
            session_date, start_time, end_time, status, hold_expires_at, notes, created_at
          ) VALUES (?, ?, ?, NULL, 'individual', ?, ?, ?, ?, 'confirmed', NULL, ?, ?)`
        )
        .run(
          resolvedRegId,
          Number(coach_id),
          resolvedStudentId,
          String(court_name || 'Court 3'),
          String(session_date),
          String(start_time),
          String(end_time),
          String(notes || '').trim(),
          nowIso()
        );

      db.exec('COMMIT');

      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(info.lastInsertRowid));
      sendAutomatedEmail({
        recipientEmail: req.user!.email,
        recipientName: req.user!.full_name,
        eventType: 'schedule_updated',
        subject: `1-on-1 Coaching Booked — ${session_date} ${start_time} (${getMonctonTzAbbr()})`,
        bodyText: `Your private coaching session is confirmed for ${session_date} from ${start_time} to ${end_time} Philippine Time (${CLUB_TIMEZONE}) on ${court_name || 'Court 3'}.`,
      });
      res.status(201).json({ booking });
    } catch (err) {
      db.exec('ROLLBACK');
      const e = err as Error & { status?: number };
      res.status(e.status || 500).json({ error: e.message || 'Booking failed' });
    }
  });

  // Upload mandatory Interac e-Transfer receipt for a payment/installment
  app.post('/api/payments/:id/receipt', requireAuth, upload.single('receipt'), (req, res) => {
    const paymentId = Number(req.params.id);
    const interacReference = String(req.body?.interac_reference || '').trim();
    if (!req.file) {
      res.status(400).json({ error: 'A receipt image or PDF file upload is mandatory' });
      return;
    }
    if (!interacReference) {
      res.status(400).json({ error: 'QR Ph / InstaPay reference number is required' });
      return;
    }

    const db = getDb();
    const payment = db
      .prepare(
        `SELECT pay.*, r.parent_user_id, r.reference_code, r.status AS reg_status,
                s.full_name AS student_name, p.name AS program_name,
                u.email AS parent_email, u.full_name AS parent_name
         FROM payments pay
         JOIN registrations r ON r.id = pay.registration_id
         JOIN students s ON s.id = r.student_id
         JOIN programs p ON p.id = r.program_id
         JOIN users u ON u.id = r.parent_user_id
         WHERE pay.id = ?`
      )
      .get(paymentId) as
      | {
          id: number;
          registration_id: number;
          installment_number: number;
          amount_cad: number;
          parent_user_id: number;
          reference_code: string;
          reg_status: string;
          student_name: string;
          program_name: string;
          parent_email: string;
          parent_name: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment record not found' });
      return;
    }
    if (req.user!.role !== 'admin' && payment.parent_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Not authorized to upload a receipt for this payment' });
      return;
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE payments
       SET interac_reference = ?, receipt_filename = ?, receipt_original_name = ?,
           receipt_uploaded_at = ?, status = 'pending_verification', rejection_reason = ''
       WHERE id = ?`
    ).run(interacReference, req.file.filename, req.file.originalname, ts, paymentId);

    // Move registration out of temporary hold into pending_verification (clearing expiry timer)
    if (payment.reg_status === 'hold' || payment.reg_status === 'pending_payment') {
      db.prepare(
        `UPDATE registrations
         SET status = 'pending_verification', hold_expires_at = NULL, updated_at = ?
         WHERE id = ?`
      ).run(ts, payment.registration_id);
      db.prepare(
        `UPDATE bookings SET hold_expires_at = NULL WHERE registration_id = ? AND status = 'hold'`
      ).run(payment.registration_id);
    }

    sendAutomatedEmail({
      recipientEmail: payment.parent_email,
      recipientName: payment.parent_name,
      eventType: 'receipt_uploaded',
      subject: `QR Ph receipt received — ${payment.reference_code}`,
      bodyText: `We received your QR Ph payment receipt (${interacReference}, ₱${payment.amount_cad.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP) for ${payment.student_name} (${payment.program_name}). Your seat is locked while our administrator completes manual verification.`,
      relatedRef: payment.reference_code,
    });

    res.json({
      payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId),
      registration: db.prepare('SELECT * FROM registrations WHERE id = ?').get(payment.registration_id),
    });
  });

  // =========================================================================
  // ADMIN PORTAL API
  // =========================================================================
  app.get('/api/admin/dashboard', requireRole('admin', 'coach'), (_req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const today = getMonctonTodayYmd();

    const regCounts = db
      .prepare(
        `SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
          SUM(CASE WHEN status = 'pending_verification' THEN 1 ELSE 0 END) as pending_verification,
          SUM(CASE WHEN status = 'hold' THEN 1 ELSE 0 END) as active_holds,
          SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) as waitlisted
         FROM registrations`
      )
      .get() as Record<string, number>;

    const paySummary = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN status = 'verified' THEN amount_cad ELSE 0 END), 0) as collected_cad,
          COALESCE(SUM(CASE WHEN status = 'pending_verification' THEN amount_cad ELSE 0 END), 0) as awaiting_verification_cad,
          COALESCE(SUM(CASE WHEN status IN ('unpaid', 'overdue') THEN amount_cad ELSE 0 END), 0) as scheduled_cad,
          SUM(CASE WHEN status = 'pending_verification' THEN 1 ELSE 0 END) as pending_receipts_count
         FROM payments`
      )
      .get() as Record<string, number>;

    const batchesRaw = db
      .prepare(
        `SELECT b.*, p.name AS program_name, lc.full_name AS lead_coach_name
         FROM batches b
         JOIN programs p ON p.id = b.program_id
         JOIN coaches lc ON lc.id = b.lead_coach_id
         WHERE b.status != 'archived'
         ORDER BY b.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const batches = batchesRaw.map((b) => ({
      ...b,
      capacity: getBatchCapacity(Number(b.id)),
    }));

    const totalSeats = batches.reduce((s, b) => s + b.capacity.max_capacity, 0);
    const occupiedSeats = batches.reduce((s, b) => s + b.capacity.occupied, 0);

    const pendingReceipts = db
      .prepare(
        `SELECT pay.*, r.reference_code, s.full_name AS student_name, u.full_name AS parent_name, p.name AS program_name
         FROM payments pay
         JOIN registrations r ON r.id = pay.registration_id
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN programs p ON p.id = r.program_id
         WHERE pay.status = 'pending_verification'
         ORDER BY pay.receipt_uploaded_at ASC`
      )
      .all();

    const waitlistQueue = db
      .prepare(
        `SELECT r.id, r.reference_code, r.waitlist_position, r.created_at,
                s.full_name AS student_name, u.full_name AS parent_name,
                b.name AS batch_name, b.id AS batch_id
         FROM registrations r
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN batches b ON b.id = r.batch_id
         WHERE r.status = 'waitlisted'
         ORDER BY r.batch_id ASC, r.waitlist_position ASC`
      )
      .all();

    // 7-day booking volume chart data anchored to America/Moncton
    const dailySchedule: Array<{ date: string; label: string; confirmed: number; holds: number; blocked: number }> = [];
    for (let i = 0; i < 7; i++) {
      const ymd = addDaysYmd(today, i);
      const bkCounts = db
        .prepare(
          `SELECT
            SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
            SUM(CASE WHEN status = 'hold' THEN 1 ELSE 0 END) as holds
           FROM bookings WHERE session_date = ?`
        )
        .get(ymd) as { confirmed: number | null; holds: number | null };
      const blkCount = db
        .prepare('SELECT COUNT(*) as c FROM coach_blocks WHERE block_date = ?')
        .get(ymd) as { c: number };
      const dt = new Date(`${ymd}T12:00:00Z`);
      const label = new Intl.DateTimeFormat('en-PH', { weekday: 'short', month: 'short', day: 'numeric' }).format(dt);
      dailySchedule.push({
        date: ymd,
        label,
        confirmed: Number(bkCounts.confirmed || 0),
        holds: Number(bkCounts.holds || 0),
        blocked: Number(blkCount.c || 0),
      });
    }

    const recentEmails = db
      .prepare('SELECT * FROM email_notifications ORDER BY sent_at DESC LIMIT 6')
      .all();

    res.json({
      timezone: CLUB_TIMEZONE,
      tzAbbr: getMonctonTzAbbr(),
      todayYmd: today,
      metrics: {
        confirmed_registrations: Number(regCounts.confirmed || 0),
        pending_verifications: Number(paySummary.pending_receipts_count || 0),
        active_holds: Number(regCounts.active_holds || 0),
        waitlisted_students: Number(regCounts.waitlisted || 0),
        collected_cad: Number(paySummary.collected_cad || 0),
        awaiting_verification_cad: Number(paySummary.awaiting_verification_cad || 0),
        scheduled_cad: Number(paySummary.scheduled_cad || 0),
        occupied_seats: occupiedSeats,
        total_seats: totalSeats,
      },
      batches,
      pendingReceipts,
      waitlistQueue,
      dailySchedule,
      recentEmails,
    });
  });

  // Programs & Batches CRUD
  app.get('/api/admin/programs', requireRole('admin', 'coach'), (_req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const programs = db.prepare('SELECT * FROM programs ORDER BY id ASC').all();
    const batchesRaw = db
      .prepare(
        `SELECT b.*, p.name AS program_name, lc.full_name AS lead_coach_name, ac.full_name AS assistant_coach_name
         FROM batches b
         JOIN programs p ON p.id = b.program_id
         JOIN coaches lc ON lc.id = b.lead_coach_id
         LEFT JOIN coaches ac ON ac.id = b.assistant_coach_id
         ORDER BY b.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
    const batches = batchesRaw.map((b) => ({ ...b, capacity: getBatchCapacity(Number(b.id)) }));
    const coaches = db.prepare('SELECT * FROM coaches ORDER BY id ASC').all();
    res.json({ programs, batches, coaches });
  });

  app.post('/api/admin/programs', requireRole('admin'), (req, res) => {
    const { name, category, summary, description, skill_range, sessions_included, fee_cad, allow_installments, installment_count } =
      req.body || {};
    if (!name || !category || !fee_cad) {
      res.status(400).json({ error: 'Name, category, and fee are required' });
      return;
    }
    const db = getDb();
    const slug = `${String(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
    const info = db
      .prepare(
        `INSERT INTO programs (slug, name, category, summary, description, skill_range, sessions_included, fee_cad, allow_installments, installment_count, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        slug,
        String(name).trim(),
        String(category),
        String(summary || '').trim(),
        String(description || '').trim(),
        String(skill_range || 'All levels').trim(),
        Number(sessions_included || 10),
        Number(fee_cad),
        allow_installments ? 1 : 0,
        Number(installment_count || 1),
        nowIso()
      );
    res.status(201).json({ program: db.prepare('SELECT * FROM programs WHERE id = ?').get(Number(info.lastInsertRowid)) });
  });

  app.post('/api/admin/batches', requireRole('admin'), (req, res) => {
    const {
      program_id,
      season_name,
      name,
      lead_coach_id,
      assistant_coach_id,
      court_name,
      day_of_week,
      start_time,
      end_time,
      start_date,
      end_date,
      max_capacity,
      fee_cad,
    } = req.body || {};
    if (!program_id || !season_name || !name || !lead_coach_id || !max_capacity) {
      res.status(400).json({ error: 'Program, season, batch name, lead coach, and max capacity are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO batches (
          program_id, season_name, name, lead_coach_id, assistant_coach_id, court_name,
          day_of_week, start_time, end_time, start_date, end_date, max_capacity, fee_cad, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      )
      .run(
        Number(program_id),
        String(season_name).trim(),
        String(name).trim(),
        Number(lead_coach_id),
        assistant_coach_id ? Number(assistant_coach_id) : null,
        String(court_name || 'Court 1 & 2').trim(),
        String(day_of_week || 'Monday / Wednesday').trim(),
        String(start_time || '17:00'),
        String(end_time || '18:30'),
        String(start_date || getMonctonTodayYmd()),
        String(end_date || addDaysYmd(getMonctonTodayYmd(), 84)),
        Number(max_capacity),
        Number(fee_cad || 5800),
        nowIso()
      );
    res.status(201).json({ batch: db.prepare('SELECT * FROM batches WHERE id = ?').get(Number(info.lastInsertRowid)) });
  });

  app.put('/api/admin/batches/:id', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    const { max_capacity, fee_cad, lead_coach_id, assistant_coach_id, status } = req.body || {};
    const db = getDb();
    const existing = db.prepare('SELECT * FROM batches WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    db.prepare(
      `UPDATE batches
       SET max_capacity = ?, fee_cad = ?, lead_coach_id = ?, assistant_coach_id = ?, status = ?
       WHERE id = ?`
    ).run(
      Number(max_capacity ?? existing.max_capacity),
      Number(fee_cad ?? existing.fee_cad),
      Number(lead_coach_id ?? existing.lead_coach_id),
      assistant_coach_id === ''
        ? null
        : assistant_coach_id
          ? Number(assistant_coach_id)
          : (existing.assistant_coach_id as number | null),
      String(status || existing.status),
      id
    );
    syncBatchStatus(id);
    res.json({ batch: db.prepare('SELECT * FROM batches WHERE id = ?').get(id) });
  });

  // Coach management
  app.post('/api/admin/coaches', requireRole('admin'), (req, res) => {
    const { full_name, title, nccp_level, bio, specialties, hourly_rate_cad, email, phone } = req.body || {};
    if (!full_name || !title || !email) {
      res.status(400).json({ error: 'Coach name, title, and email are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO coaches (full_name, title, nccp_level, bio, specialties, hourly_rate_cad, email, phone, avatar_hue, image_url, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        String(full_name).trim(),
        String(title).trim(),
        String(nccp_level || 'PBAD Regional Coach').trim(),
        String(bio || '').trim(),
        String(specialties || 'Singles & Doubles').trim(),
        Number(hourly_rate_cad || 1200),
        String(email).trim(),
        String(phone || '').trim(),
        Math.floor(Math.random() * 300),
        '/images/coaching-session.jpg',
        nowIso()
      );
    res.status(201).json({ coach: db.prepare('SELECT * FROM coaches WHERE id = ?').get(Number(info.lastInsertRowid)) });
  });

  // Coach Calendars & Slot Blocking
  app.get('/api/admin/calendar', requireRole('admin', 'coach'), (req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const startDate = String(req.query.startDate || getMonctonTodayYmd());
    const endDate = String(req.query.endDate || addDaysYmd(startDate, 6));
    const coachId = req.query.coachId ? Number(req.query.coachId) : null;

    const coaches = db.prepare('SELECT * FROM coaches WHERE active = 1 ORDER BY id ASC').all();
    const bookings = coachId
      ? db
          .prepare(
            `SELECT bk.*, c.full_name AS coach_name, s.full_name AS student_name, b.name AS batch_name, r.reference_code
             FROM bookings bk
             JOIN coaches c ON c.id = bk.coach_id
             LEFT JOIN students s ON s.id = bk.student_id
             LEFT JOIN batches b ON b.id = bk.batch_id
             LEFT JOIN registrations r ON r.id = bk.registration_id
             WHERE bk.coach_id = ? AND bk.session_date BETWEEN ? AND ?
             ORDER BY bk.session_date ASC, bk.start_time ASC`
          )
          .all(coachId, startDate, endDate)
      : db
          .prepare(
            `SELECT bk.*, c.full_name AS coach_name, s.full_name AS student_name, b.name AS batch_name, r.reference_code
             FROM bookings bk
             JOIN coaches c ON c.id = bk.coach_id
             LEFT JOIN students s ON s.id = bk.student_id
             LEFT JOIN batches b ON b.id = bk.batch_id
             LEFT JOIN registrations r ON r.id = bk.registration_id
             WHERE bk.session_date BETWEEN ? AND ?
             ORDER BY bk.session_date ASC, bk.start_time ASC`
          )
          .all(startDate, endDate);

    const blocks = coachId
      ? db
          .prepare(
            `SELECT cb.*, c.full_name AS coach_name
             FROM coach_blocks cb JOIN coaches c ON c.id = cb.coach_id
             WHERE cb.coach_id = ? AND cb.block_date BETWEEN ? AND ?
             ORDER BY cb.block_date ASC, cb.start_time ASC`
          )
          .all(coachId, startDate, endDate)
      : db
          .prepare(
            `SELECT cb.*, c.full_name AS coach_name
             FROM coach_blocks cb JOIN coaches c ON c.id = cb.coach_id
             WHERE cb.block_date BETWEEN ? AND ?
             ORDER BY cb.block_date ASC, cb.start_time ASC`
          )
          .all(startDate, endDate);

    res.json({
      startDate,
      endDate,
      timezone: CLUB_TIMEZONE,
      tzAbbr: getMonctonTzAbbr(),
      coaches,
      bookings,
      blocks,
    });
  });

  app.post('/api/admin/coach-blocks', requireRole('admin', 'coach'), (req, res) => {
    const { coach_id, block_date, start_time, end_time, reason } = req.body || {};
    if (!coach_id || !block_date || !start_time || !end_time || !reason) {
      res.status(400).json({ error: 'Coach, date, start time, end time, and reason are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO coach_blocks (coach_id, block_date, start_time, end_time, reason, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(coach_id),
        String(block_date),
        String(start_time),
        String(end_time),
        String(reason).trim(),
        req.user!.id,
        nowIso()
      );
    res.status(201).json({ block: db.prepare('SELECT * FROM coach_blocks WHERE id = ?').get(Number(info.lastInsertRowid)) });
  });

  app.delete('/api/admin/coach-blocks/:id', requireRole('admin', 'coach'), (req, res) => {
    const db = getDb();
    db.prepare('DELETE FROM coach_blocks WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.patch('/api/admin/bookings/:id', requireRole('admin', 'coach'), (req, res) => {
    const id = Number(req.params.id);
    const { status, session_date, start_time, end_time, notes } = req.body || {};
    const db = getDb();
    const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as
      | {
          id: number;
          coach_id: number;
          registration_id: number | null;
          session_date: string;
          start_time: string;
          end_time: string;
          status: string;
          notes: string;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }

    const nextDate = String(session_date || existing.session_date);
    const nextStart = String(start_time || existing.start_time);
    const nextEnd = String(end_time || existing.end_time);
    const nextStatus = String(status || existing.status);

    if (nextStatus === 'confirmed') {
      const conflict = checkCoachConflict({
        coachId: existing.coach_id,
        sessionDate: nextDate,
        startTime: nextStart,
        endTime: nextEnd,
        excludeBookingId: id,
      });
      if (conflict.conflict) {
        res.status(409).json({ error: conflict.reason });
        return;
      }
    }

    db.prepare(
      `UPDATE bookings SET status = ?, session_date = ?, start_time = ?, end_time = ?, notes = ? WHERE id = ?`
    ).run(nextStatus, nextDate, nextStart, nextEnd, String(notes ?? existing.notes), id);

    if (existing.registration_id) {
      const reg = db
        .prepare(
          `SELECT r.reference_code, u.email, u.full_name
           FROM registrations r JOIN users u ON u.id = r.parent_user_id WHERE r.id = ?`
        )
        .get(existing.registration_id) as { reference_code: string; email: string; full_name: string } | undefined;
      if (reg) {
        sendAutomatedEmail({
          recipientEmail: reg.email,
          recipientName: reg.full_name,
          eventType: 'schedule_updated',
          subject: `Booking ${nextStatus} — ${nextDate} ${nextStart} (${getMonctonTzAbbr()})`,
          bodyText: `Your coaching session (${reg.reference_code}) has been updated to status "${nextStatus}" for ${nextDate} ${nextStart}–${nextEnd} Philippine Time.`,
          relatedRef: reg.reference_code,
        });
      }
    }

    res.json({ booking: db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) });
  });

  // Registrations & Waitlist Promotion
  app.get('/api/admin/registrations', requireRole('admin', 'coach'), (_req, res) => {
    releaseExpiredHolds();
    const db = getDb();
    const registrations = db
      .prepare(
        `SELECT r.*, s.full_name AS student_name, u.full_name AS parent_name, u.email AS parent_email, u.phone AS parent_phone,
                p.name AS program_name, p.category AS program_category,
                b.name AS batch_name, b.season_name, c.full_name AS coach_name
         FROM registrations r
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN programs p ON p.id = r.program_id
         LEFT JOIN batches b ON b.id = r.batch_id
         LEFT JOIN coaches c ON c.id = r.coach_id
         ORDER BY r.id DESC`
      )
      .all();
    res.json({ registrations });
  });

  app.post('/api/admin/registrations/:id/promote-waitlist', requireRole('admin'), (req, res) => {
    releaseExpiredHolds();
    const id = Number(req.params.id);
    const db = getDb();
    const reg = db
      .prepare(
        `SELECT r.*, s.full_name AS student_name, u.email AS parent_email, u.full_name AS parent_name,
                p.name AS program_name, p.installment_count
         FROM registrations r
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN programs p ON p.id = r.program_id
         WHERE r.id = ?`
      )
      .get(id) as
      | {
          id: number;
          reference_code: string;
          batch_id: number | null;
          status: string;
          total_fee_cad: number;
          payment_plan: string;
          installment_count: number;
          student_name: string;
          parent_email: string;
          parent_name: string;
          program_name: string;
        }
      | undefined;

    if (!reg || reg.status !== 'waitlisted') {
      res.status(400).json({ error: 'Registration is not currently waitlisted' });
      return;
    }

    const settings = db.prepare('SELECT hold_minutes, interac_email FROM club_settings WHERE id = 1').get() as {
      hold_minutes: number;
      interac_email: string;
    };
    const holdUntil = addMinutesIso(Math.max(settings.hold_minutes, 60)); // 60 min hold for waitlist promotion
    const ts = nowIso();
    const todayYmd = getMonctonTodayYmd();

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `UPDATE registrations
         SET status = 'hold', waitlist_position = NULL, hold_expires_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(holdUntil, ts, id);

      const existingPays = db.prepare('SELECT COUNT(*) as c FROM payments WHERE registration_id = ?').get(id) as {
        c: number;
      };
      if (existingPays.c === 0) {
        const count = reg.payment_plan === 'installment' ? Math.max(2, reg.installment_count) : 1;
        const basePart = Math.floor((reg.total_fee_cad / count) * 100) / 100;
        for (let i = 1; i <= count; i++) {
          const amt = i === count ? Number((reg.total_fee_cad - basePart * (count - 1)).toFixed(2)) : basePart;
          const due = i === 1 ? todayYmd : addDaysYmd(todayYmd, (i - 1) * 42);
          db.prepare(
            `INSERT INTO payments (registration_id, installment_number, total_installments, amount_cad, due_date, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'unpaid', ?)`
          ).run(id, i, count, amt, due, ts);
        }
      }

      if (reg.batch_id) {
        syncBatchStatus(reg.batch_id);
      }
      db.exec('COMMIT');

      sendAutomatedEmail({
        recipientEmail: reg.parent_email,
        recipientName: reg.parent_name,
        eventType: 'waitlist_promoted',
        subject: `Seat opened — ${reg.student_name} promoted from waitlist (${reg.reference_code})`,
        bodyText: `Good news! A spot opened in ${reg.program_name}. Your registration (${reg.reference_code}) now has a temporary hold until ${formatMonctonDateTime(holdUntil)}. Open our booking lookup page with your reference code to scan QR Ph and upload your receipt.`,
        relatedRef: reg.reference_code,
      });

      res.json({ registration: db.prepare('SELECT * FROM registrations WHERE id = ?').get(id) });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/registrations/:id/status', requireRole('admin'), (req, res) => {
    const id = Number(req.params.id);
    const { status } = req.body || {};
    const db = getDb();
    const reg = db.prepare('SELECT batch_id FROM registrations WHERE id = ?').get(id) as
      | { batch_id: number | null }
      | undefined;
    if (!reg) {
      res.status(404).json({ error: 'Registration not found' });
      return;
    }
    db.prepare('UPDATE registrations SET status = ?, hold_expires_at = NULL, updated_at = ? WHERE id = ?').run(
      String(status),
      nowIso(),
      id
    );
    if (reg.batch_id) {
      syncBatchStatus(reg.batch_id);
    }
    res.json({ registration: db.prepare('SELECT * FROM registrations WHERE id = ?').get(id) });
  });

  // Payments & Manual Interac Verification + Installment Reminders
  app.get('/api/admin/payments', requireRole('admin'), (_req, res) => {
    const db = getDb();
    const today = getMonctonTodayYmd();
    // Mark overdue installments automatically
    db.prepare(`UPDATE payments SET status = 'overdue' WHERE status = 'unpaid' AND due_date < ?`).run(today);

    const payments = db
      .prepare(
        `SELECT pay.*, r.reference_code, r.status AS reg_status, r.payment_plan,
                s.full_name AS student_name, u.full_name AS parent_name, u.email AS parent_email,
                p.name AS program_name, v.full_name AS verified_by_name
         FROM payments pay
         JOIN registrations r ON r.id = pay.registration_id
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN programs p ON p.id = r.program_id
         LEFT JOIN users v ON v.id = pay.verified_by_user_id
         ORDER BY
           CASE pay.status
             WHEN 'pending_verification' THEN 1
             WHEN 'overdue' THEN 2
             WHEN 'unpaid' THEN 3
             WHEN 'rejected' THEN 4
             ELSE 5
           END,
           pay.due_date ASC`
      )
      .all();
    res.json({ payments });
  });

  app.post('/api/admin/payments/:id/verify', requireRole('admin'), (req, res) => {
    const paymentId = Number(req.params.id);
    const { decision, rejection_reason } = req.body || {};
    if (decision !== 'verify' && decision !== 'reject') {
      res.status(400).json({ error: 'Decision must be "verify" or "reject"' });
      return;
    }

    const db = getDb();
    const payment = db
      .prepare(
        `SELECT pay.*, r.reference_code, r.batch_id, s.full_name AS student_name,
                u.email AS parent_email, u.full_name AS parent_name, p.name AS program_name
         FROM payments pay
         JOIN registrations r ON r.id = pay.registration_id
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN programs p ON p.id = r.program_id
         WHERE pay.id = ?`
      )
      .get(paymentId) as
      | {
          id: number;
          registration_id: number;
          installment_number: number;
          total_installments: number;
          amount_cad: number;
          reference_code: string;
          batch_id: number | null;
          student_name: string;
          parent_email: string;
          parent_name: string;
          program_name: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }

    const ts = nowIso();
    if (decision === 'verify') {
      db.prepare(
        `UPDATE payments
         SET status = 'verified', verified_by_user_id = ?, verified_at = ?, rejection_reason = ''
         WHERE id = ?`
      ).run(req.user!.id, ts, paymentId);

      // Confirm registration & any held booking when first/full installment is verified
      db.prepare(
        `UPDATE registrations
         SET status = 'confirmed', hold_expires_at = NULL, updated_at = ?
         WHERE id = ? AND status IN ('hold', 'pending_payment', 'pending_verification')`
      ).run(ts, payment.registration_id);

      db.prepare(
        `UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL
         WHERE registration_id = ? AND status = 'hold'`
      ).run(payment.registration_id);

      if (payment.batch_id) {
        syncBatchStatus(payment.batch_id);
      }

      sendAutomatedEmail({
        recipientEmail: payment.parent_email,
        recipientName: payment.parent_name,
        eventType: 'payment_verified',
        subject: `Payment verified — ${payment.reference_code} Confirmed`,
        bodyText: `Your QR Ph payment (Installment ${payment.installment_number}/${payment.total_installments}, ₱${payment.amount_cad.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP) for ${payment.student_name} (${payment.program_name}) has been manually verified. Your registration is now confirmed.`,
        relatedRef: payment.reference_code,
      });
    } else {
      const reason = String(rejection_reason || 'Receipt amount or reference code could not be matched. Please re-upload.').trim();
      db.prepare(
        `UPDATE payments SET status = 'rejected', rejection_reason = ? WHERE id = ?`
      ).run(reason, paymentId);
      db.prepare(
        `UPDATE registrations SET status = 'pending_payment', updated_at = ? WHERE id = ? AND status = 'pending_verification'`
      ).run(ts, payment.registration_id);

      sendAutomatedEmail({
        recipientEmail: payment.parent_email,
        recipientName: payment.parent_name,
        eventType: 'payment_rejected',
        subject: `Action needed: QR Ph receipt for ${payment.reference_code}`,
        bodyText: `We could not verify your uploaded receipt for ${payment.student_name} (${payment.reference_code}). Reason: ${reason}. Please open the booking lookup page with your reference code and upload an updated QR Ph confirmation screenshot.`,
        relatedRef: payment.reference_code,
      });
    }

    res.json({
      payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId),
      registration: db.prepare('SELECT * FROM registrations WHERE id = ?').get(payment.registration_id),
    });
  });

  app.post('/api/admin/payments/send-reminders', requireRole('admin'), (_req, res) => {
    const db = getDb();
    const upcoming = db
      .prepare(
        `SELECT pay.*, r.reference_code, s.full_name AS student_name, u.email AS parent_email, u.full_name AS parent_name, p.name AS program_name
         FROM payments pay
         JOIN registrations r ON r.id = pay.registration_id
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = r.parent_user_id
         JOIN programs p ON p.id = r.program_id
         WHERE pay.status IN ('unpaid', 'overdue') AND r.status IN ('confirmed', 'pending_payment')`
      )
      .all() as Array<{
      id: number;
      installment_number: number;
      total_installments: number;
      amount_cad: number;
      due_date: string;
      status: string;
      reference_code: string;
      student_name: string;
      parent_email: string;
      parent_name: string;
      program_name: string;
    }>;

    for (const p of upcoming) {
      sendAutomatedEmail({
        recipientEmail: p.parent_email,
        recipientName: p.parent_name,
        eventType: 'installment_reminder',
        subject: `Installment ${p.installment_number}/${p.total_installments} reminder — ${p.reference_code}`,
        bodyText: `Reminder: Installment ${p.installment_number} of ${p.total_installments} (₱${p.amount_cad.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP) for ${p.student_name} (${p.program_name}) is due on ${p.due_date}. Please open the booking lookup page with your reference code to scan QR Ph and upload your receipt.`,
        relatedRef: p.reference_code,
      });
    }

    res.json({ remindersSent: upcoming.length });
  });

  // Attendance & Package Balance Tracking
  app.get('/api/admin/attendance', requireRole('admin', 'coach'), (_req, res) => {
    const db = getDb();
    const activeRegistrations = db
      .prepare(
        `SELECT r.id, r.reference_code, r.student_id, r.coach_id, r.sessions_total, r.sessions_remaining, r.status,
                s.full_name AS student_name, p.name AS program_name, p.category AS program_category,
                b.name AS batch_name, c.full_name AS coach_name
         FROM registrations r
         JOIN students s ON s.id = r.student_id
         JOIN programs p ON p.id = r.program_id
         LEFT JOIN batches b ON b.id = r.batch_id
         LEFT JOIN coaches c ON c.id = r.coach_id
         WHERE r.status = 'confirmed'
         ORDER BY s.full_name ASC`
      )
      .all();

    const records = db
      .prepare(
        `SELECT a.*, s.full_name AS student_name, c.full_name AS coach_name,
                p.name AS program_name, r.reference_code, r.sessions_remaining, r.sessions_total
         FROM attendance_records a
         JOIN students s ON s.id = a.student_id
         JOIN coaches c ON c.id = a.coach_id
         JOIN registrations r ON r.id = a.registration_id
         JOIN programs p ON p.id = r.program_id
         ORDER BY a.session_date DESC, a.id DESC`
      )
      .all();

    const coaches = db.prepare('SELECT id, full_name FROM coaches WHERE active = 1 ORDER BY id ASC').all();
    res.json({ activeRegistrations, records, coaches, todayYmd: getMonctonTodayYmd() });
  });

  app.post('/api/admin/attendance', requireRole('admin', 'coach'), (req, res) => {
    const { registration_id, booking_id, coach_id, session_date, status, deduct_session, coach_notes } = req.body || {};
    if (!registration_id || !session_date || !status) {
      res.status(400).json({ error: 'Registration, session date, and attendance status are required' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      const reg = db.prepare('SELECT * FROM registrations WHERE id = ?').get(Number(registration_id)) as
        | { id: number; student_id: number; coach_id: number | null; sessions_remaining: number; status: string }
        | undefined;
      if (!reg) {
        throw Object.assign(new Error('Registration not found'), { status: 404 });
      }

      const shouldDeduct = Boolean(deduct_session) && (status === 'present' || status === 'completed');
      if (shouldDeduct && reg.sessions_remaining <= 0) {
        throw Object.assign(new Error('Student has 0 remaining sessions on this package'), { status: 400 });
      }

      const resolvedCoach = Number(coach_id || reg.coach_id || 1);
      const info = db
        .prepare(
          `INSERT INTO attendance_records (
            registration_id, booking_id, student_id, coach_id, session_date, status,
            session_deducted, coach_notes, recorded_by_user_id, recorded_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          reg.id,
          booking_id ? Number(booking_id) : null,
          reg.student_id,
          resolvedCoach,
          String(session_date),
          String(status),
          shouldDeduct ? 1 : 0,
          String(coach_notes || '').trim(),
          req.user!.id,
          nowIso()
        );

      if (shouldDeduct) {
        db.prepare(
          `UPDATE registrations SET sessions_remaining = sessions_remaining - 1, updated_at = ? WHERE id = ?`
        ).run(nowIso(), reg.id);
      }

      if (booking_id && status === 'completed') {
        db.prepare(`UPDATE bookings SET status = 'completed' WHERE id = ?`).run(Number(booking_id));
      }

      db.exec('COMMIT');
      const updatedReg = db.prepare('SELECT * FROM registrations WHERE id = ?').get(reg.id);
      const record = db.prepare('SELECT * FROM attendance_records WHERE id = ?').get(Number(info.lastInsertRowid));
      res.status(201).json({ record, registration: updatedReg });
    } catch (err) {
      db.exec('ROLLBACK');
      const e = err as Error & { status?: number };
      res.status(e.status || 500).json({ error: e.message || 'Attendance logging failed' });
    }
  });

  // Notifications Sent Log
  app.get('/api/admin/notifications', requireRole('admin', 'coach'), (req, res) => {
    const db = getDb();
    const eventType = req.query.eventType ? String(req.query.eventType) : '';
    const rows = eventType
      ? db
          .prepare('SELECT * FROM email_notifications WHERE event_type = ? ORDER BY sent_at DESC LIMIT 200')
          .all(eventType)
      : db.prepare('SELECT * FROM email_notifications ORDER BY sent_at DESC LIMIT 200').all();
    res.json({ notifications: rows });
  });

  // Reporting & Data Export (Excel .xlsx and CSV)
  app.get('/api/admin/exports/:dataset', requireRole('admin'), (req, res) => {
    const dataset = String(req.params.dataset) as ExportDataset;
    const valid: ExportDataset[] = ['students', 'registrations', 'payments', 'batches', 'attendance'];
    if (!valid.includes(dataset)) {
      res.status(400).json({ error: 'Invalid export dataset' });
      return;
    }
    const format = String(req.query.format || 'csv').toLowerCase();
    const rows = getExportRows(dataset);
    const stamp = getMonctonTodayYmd();

    if (format === 'json') {
      res.json({ dataset, count: rows.length, rows });
      return;
    }

    if (format === 'xlsx') {
      const buf = buildXlsxBuffer(dataset, rows);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="manila-shuttle-${dataset}-${stamp}.xlsx"`);
      res.send(buf);
      return;
    }

    const csv = buildCsv(rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="manila-shuttle-${dataset}-${stamp}.csv"`);
    res.send(csv);
  });

  // Website CMS, Club Settings, News, Achievements, Inquiries
  app.get('/api/admin/cms', requireRole('admin'), (_req, res) => {
    const db = getDb();
    res.json({
      settings: db.prepare('SELECT * FROM club_settings WHERE id = 1').get(),
      news: db.prepare('SELECT * FROM news_posts ORDER BY published_date DESC, id DESC').all(),
      achievements: db.prepare('SELECT * FROM achievements ORDER BY year DESC, id DESC').all(),
      inquiries: db.prepare('SELECT * FROM contact_inquiries ORDER BY created_at DESC').all(),
    });
  });

  app.put('/api/admin/settings', requireRole('admin'), (req, res) => {
    const db = getDb();
    const cur = db.prepare('SELECT * FROM club_settings WHERE id = 1').get() as Record<string, string | number>;
    const body = req.body || {};
    db.prepare(
      `UPDATE club_settings SET
        club_name = ?, tagline = ?, address = ?, city_province = ?, phone = ?, contact_email = ?,
        interac_email = ?, interac_instructions = ?, hold_minutes = ?, policy_version = ?,
        payment_policy = ?, cancellation_policy = ?, refund_policy = ?, privacy_policy = ?, updated_at = ?
       WHERE id = 1`
    ).run(
      String(body.club_name ?? cur.club_name),
      String(body.tagline ?? cur.tagline),
      String(body.address ?? cur.address),
      String(body.city_province ?? cur.city_province),
      String(body.phone ?? cur.phone),
      String(body.contact_email ?? cur.contact_email),
      String(body.interac_email ?? cur.interac_email),
      String(body.interac_instructions ?? cur.interac_instructions),
      Number(body.hold_minutes ?? cur.hold_minutes),
      String(body.policy_version ?? cur.policy_version),
      String(body.payment_policy ?? cur.payment_policy),
      String(body.cancellation_policy ?? cur.cancellation_policy),
      String(body.refund_policy ?? cur.refund_policy),
      String(body.privacy_policy ?? cur.privacy_policy),
      nowIso()
    );
    res.json({ settings: db.prepare('SELECT * FROM club_settings WHERE id = 1').get() });
  });

  app.post('/api/admin/news', requireRole('admin'), (req, res) => {
    const { title, category, published_date, summary, body } = req.body || {};
    if (!title || !summary) {
      res.status(400).json({ error: 'Title and summary are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO news_posts (title, category, published_date, summary, body, published)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .run(
        String(title).trim(),
        String(category || 'Club News').trim(),
        String(published_date || getMonctonTodayYmd()),
        String(summary).trim(),
        String(body || summary).trim()
      );
    res.status(201).json({ post: db.prepare('SELECT * FROM news_posts WHERE id = ?').get(Number(info.lastInsertRowid)) });
  });

  app.delete('/api/admin/news/:id', requireRole('admin'), (req, res) => {
    const db = getDb();
    db.prepare('DELETE FROM news_posts WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/admin/achievements', requireRole('admin'), (req, res) => {
    const { year, title, event_name, athlete_or_team, result, summary } = req.body || {};
    if (!title || !event_name || !athlete_or_team) {
      res.status(400).json({ error: 'Title, event name, and athlete/team are required' });
      return;
    }
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO achievements (year, title, event_name, athlete_or_team, result, summary)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(year || 2026),
        String(title).trim(),
        String(event_name).trim(),
        String(athlete_or_team).trim(),
        String(result || 'Finalist').trim(),
        String(summary || '').trim()
      );
    res.status(201).json({
      achievement: db.prepare('SELECT * FROM achievements WHERE id = ?').get(Number(info.lastInsertRowid)),
    });
  });

  app.delete('/api/admin/achievements/:id', requireRole('admin'), (req, res) => {
    const db = getDb();
    db.prepare('DELETE FROM achievements WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.patch('/api/admin/inquiries/:id', requireRole('admin'), (req, res) => {
    const db = getDb();
    db.prepare('UPDATE contact_inquiries SET status = ? WHERE id = ?').run(
      String(req.body?.status || 'replied'),
      Number(req.params.id)
    );
    res.json({ ok: true });
  });

  // Security, Policy Acceptances, Backups & Hold Sweep
  app.get('/api/admin/security', requireRole('admin'), (_req, res) => {
    const db = getDb();
    const policyAcceptances = db
      .prepare(
        `SELECT pa.*, u.full_name AS user_name, u.email AS user_email, r.reference_code
         FROM policy_acceptances pa
         JOIN users u ON u.id = pa.user_id
         LEFT JOIN registrations r ON r.id = pa.registration_id
         ORDER BY pa.accepted_at DESC LIMIT 100`
      )
      .all();
    const backups = db
      .prepare(
        `SELECT b.*, u.full_name AS created_by_name
         FROM backup_logs b
         LEFT JOIN users u ON u.id = b.created_by_user_id
         ORDER BY b.created_at DESC LIMIT 30`
      )
      .all();
    res.json({ policyAcceptances, backups });
  });

  app.post('/api/admin/backups', requireRole('admin'), (req, res) => {
    const dbPath = getDbPath();
    if (dbPath === ':memory:' || !fs.existsSync(dbPath)) {
      res.status(400).json({ error: 'Database file is not on disk' });
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `manila-shuttle-backup-${stamp}.db`;
    const dest = path.join(getDataDir(), 'backups', filename);
    fs.copyFileSync(dbPath, dest);
    const stat = fs.statSync(dest);

    const db = getDb();
    const info = db
      .prepare('INSERT INTO backup_logs (filename, size_bytes, created_by_user_id, created_at) VALUES (?, ?, ?, ?)')
      .run(filename, stat.size, req.user!.id, nowIso());
    res.status(201).json({
      backup: db.prepare('SELECT * FROM backup_logs WHERE id = ?').get(Number(info.lastInsertRowid)),
    });
  });

  app.get('/api/admin/backups/:filename', requireRole('admin'), (req, res) => {
    const filename = path.basename(String(req.params.filename));
    const filePath = path.join(getDataDir(), 'backups', filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Backup not found' });
      return;
    }
    res.download(filePath, filename);
  });

  app.post('/api/admin/holds/sweep', requireRole('admin'), (_req, res) => {
    const result = releaseExpiredHolds();
    res.json(result);
  });

  // Error handler (including Multer upload errors)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: err.message || 'Request failed' });
  });

  // Serve built frontend in production / preview
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/uploads\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
