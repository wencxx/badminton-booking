import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.ts';
import { addDaysYmd, addMinutesIso, getMonctonTodayYmd, nowIso } from './time.ts';

let dbInstance: DatabaseSync | null = null;
let currentDbPath = '';

export function getDataDir(): string {
  const dir = process.env.FBC_DATA_DIR || path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  return dir;
}

export function getDbPath(): string {
  if (currentDbPath) return currentDbPath;
  return path.join(getDataDir(), 'club.db');
}

export function initDb(customPath?: string): DatabaseSync {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  const dbPath = customPath || path.join(getDataDir(), 'club.db');
  currentDbPath = dbPath;
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  createSchema(db);
  seedIfEmpty(db);
  dbInstance = db;
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDb();
  }
  return dbInstance;
}

function createSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      club_name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      address TEXT NOT NULL,
      city_province TEXT NOT NULL,
      phone TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      interac_email TEXT NOT NULL,
      interac_instructions TEXT NOT NULL,
      hold_minutes INTEGER NOT NULL DEFAULT 15,
      timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
      policy_version TEXT NOT NULL DEFAULT '2026.1',
      payment_policy TEXT NOT NULL,
      cancellation_policy TEXT NOT NULL,
      refund_policy TEXT NOT NULL,
      privacy_policy TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coaches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      title TEXT NOT NULL,
      nccp_level TEXT NOT NULL,
      bio TEXT NOT NULL,
      specialties TEXT NOT NULL,
      hourly_rate_cad REAL NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      avatar_hue INTEGER NOT NULL DEFAULT 130,
      image_url TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('admin', 'coach', 'parent')),
      coach_id INTEGER REFERENCES coaches(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      skill_level TEXT NOT NULL,
      racket_hand TEXT NOT NULL DEFAULT 'Right',
      medical_notes TEXT NOT NULL DEFAULT '',
      emergency_contact TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('individual', 'seasonal', 'competitive', 'summer')),
      summary TEXT NOT NULL,
      description TEXT NOT NULL,
      skill_range TEXT NOT NULL,
      sessions_included INTEGER NOT NULL,
      fee_cad REAL NOT NULL,
      allow_installments INTEGER NOT NULL DEFAULT 1,
      installment_count INTEGER NOT NULL DEFAULT 2,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
      season_name TEXT NOT NULL,
      name TEXT NOT NULL,
      lead_coach_id INTEGER NOT NULL REFERENCES coaches(id),
      assistant_coach_id INTEGER REFERENCES coaches(id),
      court_name TEXT NOT NULL,
      day_of_week TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      max_capacity INTEGER NOT NULL,
      fee_cad REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'full', 'archived')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference_code TEXT NOT NULL UNIQUE,
      parent_user_id INTEGER NOT NULL REFERENCES users(id),
      student_id INTEGER NOT NULL REFERENCES students(id),
      program_id INTEGER NOT NULL REFERENCES programs(id),
      batch_id INTEGER REFERENCES batches(id),
      coach_id INTEGER REFERENCES coaches(id),
      total_fee_cad REAL NOT NULL,
      payment_plan TEXT NOT NULL CHECK (payment_plan IN ('full', 'installment')),
      sessions_total INTEGER NOT NULL,
      sessions_remaining INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('hold', 'pending_payment', 'pending_verification', 'confirmed', 'waitlisted', 'cancelled', 'expired')),
      hold_expires_at TEXT,
      waitlist_position INTEGER,
      policy_version_accepted TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
      installment_number INTEGER NOT NULL DEFAULT 1,
      total_installments INTEGER NOT NULL DEFAULT 1,
      amount_cad REAL NOT NULL,
      due_date TEXT NOT NULL,
      interac_reference TEXT NOT NULL DEFAULT '',
      receipt_filename TEXT,
      receipt_original_name TEXT,
      receipt_uploaded_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('unpaid', 'pending_verification', 'verified', 'rejected', 'overdue')),
      verified_by_user_id INTEGER REFERENCES users(id),
      verified_at TEXT,
      rejection_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_id INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
      coach_id INTEGER NOT NULL REFERENCES coaches(id),
      student_id INTEGER REFERENCES students(id),
      batch_id INTEGER REFERENCES batches(id),
      booking_type TEXT NOT NULL CHECK (booking_type IN ('individual', 'group')),
      court_name TEXT NOT NULL,
      session_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('hold', 'confirmed', 'completed', 'cancelled', 'expired')),
      hold_expires_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coach_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coach_id INTEGER NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
      block_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      student_id INTEGER NOT NULL REFERENCES students(id),
      coach_id INTEGER NOT NULL REFERENCES coaches(id),
      session_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'excused', 'completed')),
      session_deducted INTEGER NOT NULL DEFAULT 0,
      coach_notes TEXT NOT NULL DEFAULT '',
      recorded_by_user_id INTEGER REFERENCES users(id),
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      event_type TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      related_ref TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('sent', 'logged_local', 'failed')),
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS policy_acceptances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      registration_id INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
      policy_version TEXT NOT NULL,
      accepted_at TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS achievements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      year INTEGER NOT NULL,
      title TEXT NOT NULL,
      event_name TEXT NOT NULL,
      athlete_or_team TEXT NOT NULL,
      result TEXT NOT NULL,
      summary TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS news_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      published_date TEXT NOT NULL,
      summary TEXT NOT NULL,
      body TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS contact_inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'replied', 'closed')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
  `);
}

function seedIfEmpty(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as c FROM club_settings').get() as { c: number };
  if (existing.c > 0) return;

  const ts = nowIso();
  const today = getMonctonTodayYmd();

  // 1. Club Settings
  db.prepare(
    `INSERT INTO club_settings (
      id, club_name, tagline, address, city_province, phone, contact_email,
      interac_email, interac_instructions, hold_minutes, timezone, policy_version,
      payment_policy, cancellation_policy, refund_policy, privacy_policy, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'Manila Shuttle Club',
    'Structured badminton coaching on four tournament-grade courts in Makati City, Metro Manila.',
    '485 Chino Roces Avenue, Makati City',
    'Metro Manila 1231, Philippines',
    '+63 2 8555 0148',
    'desk@manilashuttle.ph',
    'payments@manilashuttle.ph',
    'Scan the Manila Shuttle Club QR Ph code using GCash, Maya, BPI, BDO, UnionBank, Metrobank, or any QR Ph-enabled app and send the exact amount in PHP. Include your registration reference code (for example, MSC-2026-1001) in the notes field, then upload your confirmation screenshot or PDF receipt within 15 minutes to keep your reserved seat.',
    15,
    'Asia/Manila',
    '2026.1',
    'All coaching fees are billed in Philippine Pesos (PHP) via QR Ph (GCash, Maya, and Philippine InstaPay banks). Seats held online require a receipt upload within 15 minutes; registrations are confirmed only after manual administrator verification of the payment receipt. Approved installment plans split seasonal tuition into two equal payments due at registration and on week 6.',
    'Individual coaching sessions may be rescheduled or cancelled with at least 24 hours notice in Philippine Time (Asia/Manila) without losing a package credit. Cancellations inside 24 hours or no-shows forfeit one session credit unless supported by a medical certificate.',
    'Seasonal, Competitive, and Summer program withdrawals requested at least 14 days prior to the batch start date receive a 100% refund less a ₱500 PHP administrative fee. Withdrawals within 14 days of start receive a 50% credit toward a future season. No cash refunds are issued after the second scheduled session.',
    'Manila Shuttle Club collects player, emergency contact, medical note, and payment receipt records solely to deliver badminton coaching, ensure court safety, and maintain financial audit records in compliance with the Philippine Data Privacy Act. Policy acceptance timestamps are retained alongside registration records and backups are generated regularly.',
    ts
  );

  // 2. Coaches
  const insertCoach = db.prepare(
    `INSERT INTO coaches (full_name, title, nccp_level, bio, specialties, hourly_rate_cad, email, phone, avatar_hue, image_url, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  const c1 = Number(
    insertCoach.run(
      'Marco Villanueva',
      'Head Coach & Singles Director',
      'BWF Level 2 / PBAD Certified Coach',
      'Former UAAP champion and Philippine national pool sparring partner with 14 years coaching junior tournament squads in Metro Manila.',
      'Singles footwork, deception, tactical video review, tournament prep',
      1500,
      'marco@manilashuttle.ph',
      '+63 917 555 0181',
      115,
      '/images/coaching-session.jpg',
      ts
    ).lastInsertRowid
  );
  const c2 = Number(
    insertCoach.run(
      'Bianca Lim',
      'Senior Doubles & Junior Performance Coach',
      'BWF Level 1 / Former UAAP Doubles MVP',
      'National doubles specialist focused on front-court interception, flat-drive speed, and structured U15–U19 competitive conditioning.',
      'Doubles rotation, net-kill mechanics, junior squad conditioning',
      1350,
      'bianca@manilashuttle.ph',
      '+63 917 555 0182',
      205,
      '/images/competitive-rally.jpg',
      ts
    ).lastInsertRowid
  );
  const c3 = Number(
    insertCoach.run(
      'Rafael Mendoza',
      'Youth Foundations & Summer Camp Lead',
      'PBAD Regional Coach (Level 1)',
      'Dedicated Manila youth educator who builds proper grip habits, court awareness, and movement fundamentals for ages 7 to 14.',
      'Youth fundamentals, grip & overhead clear, beginner group camps',
      1100,
      'rafael@manilashuttle.ph',
      '+63 917 555 0183',
      38,
      '/images/shuttle-detail.jpg',
      ts
    ).lastInsertRowid
  );

  // 3. Users (Admin, Coach, 3 Parents)
  const insertUser = db.prepare(
    `INSERT INTO users (email, password_hash, full_name, phone, role, coach_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const adminId = Number(
    insertUser.run(
      'admin@manilashuttle.ph',
      hashPassword('Admin123!'),
      'Maricel Santos',
      '+63 2 8555 0148',
      'admin',
      null,
      ts
    ).lastInsertRowid
  );
  insertUser.run(
    'marco@manilashuttle.ph',
    hashPassword('Coach123!'),
    'Marco Villanueva',
    '+63 917 555 0181',
    'coach',
    c1,
    ts
  );
  const p1 = Number(
    insertUser.run(
      'parent@manilashuttle.ph',
      hashPassword('Parent123!'),
      'Elena Reyes',
      '+63 917 555 0192',
      'parent',
      null,
      ts
    ).lastInsertRowid
  );
  const p2 = Number(
    insertUser.run(
      'carlo.tan@example.ph',
      hashPassword('Parent123!'),
      'Carlo Tan',
      '+63 917 555 0194',
      'parent',
      null,
      ts
    ).lastInsertRowid
  );
  const p3 = Number(
    insertUser.run(
      'patricia.cruz@example.ph',
      hashPassword('Parent123!'),
      'Patricia Cruz',
      '+63 917 555 0199',
      'parent',
      null,
      ts
    ).lastInsertRowid
  );

  // 4. Students (multi-child parent accounts!)
  const insertStudent = db.prepare(
    `INSERT INTO students (parent_user_id, full_name, date_of_birth, skill_level, racket_hand, medical_notes, emergency_contact, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const s1 = Number(
    insertStudent.run(
      p1,
      'Miguel Reyes',
      '2012-04-14',
      'Competitive U15',
      'Right',
      'Mild seasonal asthma; carries inhaler in racket bag',
      'Paolo Reyes +63 917 555 0193',
      ts
    ).lastInsertRowid
  );
  const s2 = Number(
    insertStudent.run(
      p1,
      'Sofia Reyes',
      '2015-09-02',
      'Youth Beginner',
      'Left',
      'None',
      'Paolo Reyes +63 917 555 0193',
      ts
    ).lastInsertRowid
  );
  const s3 = Number(
    insertStudent.run(
      p2,
      'Isabelle Tan',
      '2010-11-21',
      'Competitive U17',
      'Right',
      'None',
      'Grace Tan +63 917 555 0195',
      ts
    ).lastInsertRowid
  );
  const s4 = Number(
    insertStudent.run(
      p2,
      'Lucas Tan',
      '2013-02-08',
      'Intermediate',
      'Right',
      'Peanut allergy (EpiPen in bag)',
      'Grace Tan +63 917 555 0195',
      ts
    ).lastInsertRowid
  );
  const s5 = Number(
    insertStudent.run(
      p3,
      'Gabriel Cruz',
      '2011-07-19',
      'Intermediate',
      'Right',
      'None',
      'Mark Cruz +63 917 555 0198',
      ts
    ).lastInsertRowid
  );

  // 5. Programs (All 4 categories: individual, seasonal, competitive, summer)
  const insertProgram = db.prepare(
    `INSERT INTO programs (slug, name, category, summary, description, skill_range, sessions_included, fee_cad, allow_installments, installment_count, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  const progIndividual = Number(
    insertProgram.run(
      'individual-5-pack',
      'Individual 1-on-1 Coaching (5-Session Pack)',
      'individual',
      'Five 60-minute private court sessions with your chosen BWF/PBAD coach.',
      'Tailored footwork, stroke mechanics, and match-play feedback with dedicated court booking in Philippine Time (Asia/Manila). Package credits track automatically as sessions are completed.',
      'All levels (ages 8 to adult)',
      5,
      6800,
      0,
      1,
      ts
    ).lastInsertRowid
  );
  const progSeasonal = Number(
    insertProgram.run(
      'manila-youth-foundations',
      'Seasonal Youth Foundations',
      'seasonal',
      'Twelve-week structured group training twice weekly on Courts 1 and 2.',
      'Progressive grip, serve, clear, drop, and rally footwork grouped by age and ability. Small court ratios (maximum 8 athletes per batch) ensure real shuttle volume every session.',
      'Beginner to Intermediate (ages 7–14)',
      12,
      5800,
      1,
      2,
      ts
    ).lastInsertRowid
  );
  const progCompetitive = Number(
    insertProgram.run(
      'national-competitive-squad',
      'Manila Competitive Tournament Squad',
      'competitive',
      'High-intensity tournament preparation for U15, U17, and U19 junior players.',
      'Multi-shuttle feeding, doubles tactical patterns, match conditioning, and coach benching at PBAD-sanctioned Philippine tournaments. Two-installment tuition available.',
      'Competitive / Tournament (ages 12–19)',
      16,
      9200,
      1,
      2,
      ts
    ).lastInsertRowid
  );
  const progSummer = Number(
    insertProgram.run(
      'summer-shuttle-intensive',
      'Summer Shuttle Intensive Camp',
      'summer',
      'Five-day full-morning technical camp in April and May.',
      'Focused daily blocks covering overhead biomechanics, net play, agility ladders, and Friday ladder matches. Open to Metro Manila and visiting regional athletes.',
      'All Youth Levels (ages 8–17)',
      5,
      4500,
      0,
      1,
      ts
    ).lastInsertRowid
  );

  // 6. Batches (with realistic capacity — including one full batch to demonstrate Waitlist!)
  const insertBatch = db.prepare(
    `INSERT INTO batches (program_id, season_name, name, lead_coach_id, assistant_coach_id, court_name, day_of_week, start_time, end_time, start_date, end_date, max_capacity, fee_cad, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const b1 = Number(
    insertBatch.run(
      progSeasonal,
      'Term 1 2027',
      'Youth Foundations — Tue/Thu 16:30',
      c3,
      c2,
      'Court 1 & 2',
      'Tuesday / Thursday',
      '16:30',
      '18:00',
      addDaysYmd(today, 5),
      addDaysYmd(today, 89),
      8,
      5800,
      'open',
      ts
    ).lastInsertRowid
  );
  const b2 = Number(
    insertBatch.run(
      progCompetitive,
      'Term 1 2027',
      'Competitive Squad — Mon/Wed 18:00',
      c1,
      c2,
      'Court 3 & 4',
      'Monday / Wednesday',
      '18:00',
      '20:00',
      addDaysYmd(today, 3),
      addDaysYmd(today, 115),
      2, // Deliberately tight capacity of 2 so waitlist workflow is immediately visible and testable!
      9200,
      'full',
      ts
    ).lastInsertRowid
  );
  const b3 = Number(
    insertBatch.run(
      progSeasonal,
      'Term 1 2027',
      'Saturday Junior Rally — Sat 10:00',
      c2,
      c3,
      'Court 1 & 2',
      'Saturday',
      '10:00',
      '11:30',
      addDaysYmd(today, 7),
      addDaysYmd(today, 91),
      8,
      5800,
      'open',
      ts
    ).lastInsertRowid
  );
  const b4 = Number(
    insertBatch.run(
      progSummer,
      'Summer 2027',
      'April Intensive Week 1 — Mon–Fri 09:00',
      c3,
      c1,
      'Courts 1–4',
      'Mon–Fri',
      '09:00',
      '12:00',
      '2027-04-12',
      '2027-04-16',
      12,
      4500,
      'open',
      ts
    ).lastInsertRowid
  );

  // 7. Registrations (covering confirmed, pending_verification, hold, waitlisted, individual package)
  const insertReg = db.prepare(
    `INSERT INTO registrations (
      reference_code, parent_user_id, student_id, program_id, batch_id, coach_id,
      total_fee_cad, payment_plan, sessions_total, sessions_remaining, status,
      hold_expires_at, waitlist_position, policy_version_accepted, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // R1: Olivier LeBlanc in Provincial Squad (confirmed, installment plan: 1st verified, 2nd scheduled)
  const r1 = Number(
    insertReg.run(
      'MSC-2026-1001',
      p1,
      s1,
      progCompetitive,
      b2,
      c1,
      9200,
      'installment',
      16,
      14,
      'confirmed',
      null,
      null,
      '2026.1',
      'Preparing for PBAD National Junior Open',
      ts,
      ts
    ).lastInsertRowid
  );

  // R2: Isabelle Tan in Competitive Squad (confirmed, full paid) -> fills b2 (2/2)!
  const r2 = Number(
    insertReg.run(
      'MSC-2026-1002',
      p2,
      s3,
      progCompetitive,
      b2,
      c1,
      9200,
      'full',
      16,
      15,
      'confirmed',
      null,
      null,
      '2026.1',
      'U17 singles + doubles',
      ts,
      ts
    ).lastInsertRowid
  );

  // R3: Gabriel Cruz WAITLISTED on Competitive Squad (#1 on waitlist)
  const r3 = Number(
    insertReg.run(
      'MSC-2026-1003',
      p3,
      s5,
      progCompetitive,
      b2,
      c1,
      9200,
      'installment',
      16,
      16,
      'waitlisted',
      null,
      1,
      '2026.1',
      'Ready to join as soon as a spot opens',
      ts,
      ts
    ).lastInsertRowid
  );

  // R4: Sofia Reyes in Youth Foundations (pending_verification with uploaded receipt!)
  const r4 = Number(
    insertReg.run(
      'MSC-2026-1004',
      p1,
      s2,
      progSeasonal,
      b1,
      c3,
      5800,
      'full',
      12,
      12,
      'pending_verification',
      null,
      null,
      '2026.1',
      'First Makati term',
      ts,
      ts
    ).lastInsertRowid
  );

  // R5: Miguel Reyes 5-session Individual package with Marco Villanueva (confirmed, 3 sessions remaining)
  const r5 = Number(
    insertReg.run(
      'MSC-2026-1005',
      p1,
      s1,
      progIndividual,
      null,
      c1,
      6800,
      'full',
      5,
      3,
      'confirmed',
      null,
      null,
      '2026.1',
      'Focus on backhand clear and jump smash footwork',
      ts,
      ts
    ).lastInsertRowid
  );

  // R6: Lucas Tan in Saturday Junior Rally (active temporary hold expiring in 14 min!)
  const r6 = Number(
    insertReg.run(
      'MSC-2026-1006',
      p2,
      s4,
      progSeasonal,
      b3,
      c2,
      5800,
      'installment',
      12,
      12,
      'hold',
      addMinutesIso(14),
      null,
      '2026.1',
      'Holding seat while completing QR Ph payment',
      ts,
      ts
    ).lastInsertRowid
  );

  // Create a sample receipt file on disk so previewing it in Admin works immediately!
  const sampleReceiptName = 'sample-qrph-msc-1004.svg';
  const sampleReceiptPath = path.join(getDataDir(), 'uploads', sampleReceiptName);
  if (!fs.existsSync(sampleReceiptPath)) {
    fs.writeFileSync(
      sampleReceiptPath,
      `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
  <rect width="640" height="400" fill="#ffffff"/>
  <rect x="0" y="0" width="640" height="68" fill="#2a1d17"/>
  <rect x="32" y="23" width="8" height="22" fill="#0038a8"/>
  <rect x="42" y="23" width="8" height="22" fill="#ce1126"/>
  <rect x="52" y="23" width="8" height="22" fill="#fcd116"/>
  <text x="74" y="42" fill="#ffffff" font-family="sans-serif" font-size="20" font-weight="700">QR Ph · InstaPay Payment Receipt</text>
  <text x="32" y="114" fill="#5d5f60" font-family="sans-serif" font-size="13">MERCHANT</text>
  <text x="32" y="138" fill="#131416" font-family="sans-serif" font-size="18" font-weight="600">Manila Shuttle Club (QR Ph · Makati City)</text>
  <text x="32" y="184" fill="#5d5f60" font-family="sans-serif" font-size="13">AMOUNT PAID</text>
  <text x="32" y="214" fill="#456f3a" font-family="sans-serif" font-size="28" font-weight="700">₱5,800.00 PHP</text>
  <text x="32" y="264" fill="#5d5f60" font-family="sans-serif" font-size="13">QR PH / INSTAPAY REFERENCE NUMBER</text>
  <text x="32" y="288" fill="#131416" font-family="sans-serif" font-size="17" font-weight="600">QRPH-904812091 · MSC-2026-1004 (Sofia Reyes)</text>
  <text x="32" y="344" fill="#5d5f60" font-family="sans-serif" font-size="13">STATUS: Completed via GCash QR Ph · Sender: Elena Reyes</text>
</svg>`,
      'utf8'
    );
  }

  // 8. Payments & Installments
  const insertPay = db.prepare(
    `INSERT INTO payments (
      registration_id, installment_number, total_installments, amount_cad, due_date,
      interac_reference, receipt_filename, receipt_original_name, receipt_uploaded_at,
      status, verified_by_user_id, verified_at, rejection_reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  // R1: Installment 1 verified (₱4,600), Installment 2 scheduled (₱4,600)
  insertPay.run(r1, 1, 2, 4600, addDaysYmd(today, -10), 'QRPH-904204112', sampleReceiptName, 'qrph-r1-inst1.svg', ts, 'verified', adminId, ts, '', ts);
  insertPay.run(r1, 2, 2, 4600, addDaysYmd(today, 32), '', null, null, null, 'unpaid', null, null, '', ts);
  // R2: Full verified (₱9,200)
  insertPay.run(r2, 1, 1, 9200, addDaysYmd(today, -8), 'QRPH-904290044', sampleReceiptName, 'qrph-r2-full.svg', ts, 'verified', adminId, ts, '', ts);
  // R4: Full pending verification (₱5,800) — Admin can verify right away!
  insertPay.run(r4, 1, 1, 5800, today, 'QRPH-904812091', sampleReceiptName, 'qrph-sofia-reyes.svg', ts, 'pending_verification', null, null, '', ts);
  // R5: Individual 5-pack verified (₱6,800)
  insertPay.run(r5, 1, 1, 6800, addDaysYmd(today, -14), 'QRPH-903901220', sampleReceiptName, 'qrph-miguel-5pack.svg', ts, 'verified', adminId, ts, '', ts);
  // R6: Installment 1 unpaid (active hold), Installment 2 scheduled
  insertPay.run(r6, 1, 2, 2900, today, '', null, null, null, 'unpaid', null, null, '', ts);
  insertPay.run(r6, 2, 2, 2900, addDaysYmd(today, 42), '', null, null, null, 'unpaid', null, null, '', ts);

  // 9. Bookings (Coach calendar entries for today & upcoming days in Asia/Manila)
  const insertBooking = db.prepare(
    `INSERT INTO bookings (registration_id, coach_id, student_id, batch_id, booking_type, court_name, session_date, start_time, end_time, status, hold_expires_at, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const bk1 = Number(
    insertBooking.run(r5, c1, s1, null, 'individual', 'Court 3', today, '15:00', '16:00', 'confirmed', null, 'Backhand overhead footwork drill', ts).lastInsertRowid
  );
  insertBooking.run(r5, c1, s1, null, 'individual', 'Court 3', addDaysYmd(today, 2), '16:00', '17:00', 'confirmed', null, 'Match play video review', ts);
  insertBooking.run(null, c1, null, b2, 'group', 'Court 3 & 4', addDaysYmd(today, 1), '18:00', '20:00', 'confirmed', null, 'Competitive Squad — Evening session', ts);
  insertBooking.run(null, c3, null, b1, 'group', 'Court 1 & 2', today, '16:30', '18:00', 'confirmed', null, 'Youth Foundations group training', ts);
  insertBooking.run(null, c2, s3, null, 'individual', 'Court 2', addDaysYmd(today, 1), '15:30', '16:30', 'confirmed', null, 'Doubles front-court pressure drill', ts);
  insertBooking.run(r6, c2, s4, b3, 'group', 'Court 1 & 2', addDaysYmd(today, 3), '10:00', '11:30', 'hold', addMinutesIso(14), 'Temporary seat hold awaiting receipt', ts);

  // 10. Coach Slot Blocks
  const insertBlock = db.prepare(
    `INSERT INTO coach_blocks (coach_id, block_date, start_time, end_time, reason, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertBlock.run(c1, today, '12:00', '13:30', 'PBAD Coaching Briefing — Rizal Memorial', adminId, ts);
  insertBlock.run(c2, addDaysYmd(today, 2), '09:00', '12:00', 'Quezon City Junior Qualifier Travel', adminId, ts);
  insertBlock.run(c3, addDaysYmd(today, 1), '13:00', '14:30', 'Court 1 Net & Lighting Maintenance', adminId, ts);

  // 11. Attendance Records
  const insertAtt = db.prepare(
    `INSERT INTO attendance_records (registration_id, booking_id, student_id, coach_id, session_date, status, session_deducted, coach_notes, recorded_by_user_id, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertAtt.run(r5, null, s1, c1, addDaysYmd(today, -7), 'completed', 1, 'Strong split-step timing on forehand corners.', adminId, ts);
  insertAtt.run(r5, null, s1, c1, addDaysYmd(today, -3), 'completed', 1, 'Consistent cross-court net drops; continue backhand clear.', adminId, ts);
  insertAtt.run(r1, null, s1, c1, addDaysYmd(today, -4), 'present', 1, 'Full squad intensity; won 2 of 3 ladder matches.', adminId, ts);
  insertAtt.run(r2, null, s3, c1, addDaysYmd(today, -4), 'present', 1, 'Sharp mid-court defence during doubles rotation.', adminId, ts);
  void bk1;

  // 12. Automated Email Notifications (Sent Log)
  const insertEmail = db.prepare(
    `INSERT INTO email_notifications (recipient_email, recipient_name, event_type, subject, body_text, related_ref, status, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertEmail.run(
    'parent@manilashuttle.ph',
    'Elena Reyes',
    'receipt_uploaded',
    'Receipt received for MSC-2026-1004 — Pending Verification',
    'We received your QR Ph payment receipt (ref QRPH-904812091) for ₱5,800.00 PHP for Sofia Reyes (Seasonal Youth Foundations). Our administrator will verify and confirm within 24 hours.',
    'MSC-2026-1004',
    'logged_local',
    ts
  );
  insertEmail.run(
    'parent@manilashuttle.ph',
    'Elena Reyes',
    'payment_verified',
    'Payment verified — MSC-2026-1001 Confirmed',
    'Installment 1 of 2 (₱4,600.00 PHP) for Miguel Reyes (Manila Competitive Tournament Squad) is verified. Installment 2 (₱4,600.00 PHP) is scheduled for ' + addDaysYmd(today, 32) + '.',
    'MSC-2026-1001',
    'logged_local',
    ts
  );
  insertEmail.run(
    'patricia.cruz@example.ph',
    'Patricia Cruz',
    'waitlist_joined',
    'Waitlist confirmation #1 — Competitive Squad (MSC-2026-1003)',
    'Gabriel Cruz is #1 on the waitlist for Competitive Squad — Mon/Wed 18:00. We will email you immediately if a seat opens or an unpaid hold expires.',
    'MSC-2026-1003',
    'logged_local',
    ts
  );
  insertEmail.run(
    'carlo.tan@example.ph',
    'Carlo Tan',
    'hold_created',
    '15-minute seat hold active — MSC-2026-1006',
    'Your seat for Lucas Tan in Saturday Junior Rally is temporarily held for 15 minutes (Philippine Time). Please scan our QR Ph code to pay ₱2,900.00 PHP and upload your receipt to lock in enrollment.',
    'MSC-2026-1006',
    'logged_local',
    ts
  );

  // 13. Policy Acceptance Records
  const insertPol = db.prepare(
    `INSERT INTO policy_acceptances (user_id, registration_id, policy_version, accepted_at, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertPol.run(p1, r1, '2026.1', ts, '112.198.44.18', 'Mozilla/5.0 (Macintosh; Intel Mac OS X)');
  insertPol.run(p1, r4, '2026.1', ts, '112.198.44.18', 'Mozilla/5.0 (Macintosh; Intel Mac OS X)');
  insertPol.run(p2, r2, '2026.1', ts, '112.198.82.91', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)');
  insertPol.run(p3, r3, '2026.1', ts, '112.198.19.104', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');

  // 14. Club Achievements
  const insertAch = db.prepare(
    `INSERT INTO achievements (year, title, event_name, athlete_or_team, result, summary)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertAch.run(2026, 'U17 Girls Singles Gold', 'PBAD Philippine National Junior Open', 'Isabelle Tan', '1st Place', 'Undefeated across four main-draw rounds at Rizal Memorial Coliseum without dropping a game.');
  insertAch.run(2026, 'U15 Boys Doubles Finalist', 'Metro Manila Inter-Club Junior Circuit', 'Miguel Reyes & Nathan Go', '2nd Place', 'Reached the championship match in a 32-pair NCR draw in Pasig.');
  insertAch.run(2025, 'Club of the Year — Junior Development', 'Metro Manila Badminton Federation Awards', 'Manila Shuttle Club', 'Regional Honour', 'Recognized for 94% youth retention and three BWF/PBAD-certified coaches on court.');
  insertAch.run(2025, 'U19 Mixed Doubles Bronze', 'Luzon Open Badminton Championships', 'Andrea Bautista & Enzo Ramos', '3rd Place', 'Earned Luzon podium finish after stepping up from the Makati competitive squad.');

  // 15. News & Announcements
  const insertNews = db.prepare(
    `INSERT INTO news_posts (title, category, published_date, summary, body, published)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertNews.run(
    'Term 1 2027 Registration Open — Philippine Time (PHT)',
    'Registration',
    addDaysYmd(today, -6),
    'Youth Foundations, Competitive Squad, and 1-on-1 packages are now open for online booking in PHP.',
    'Players can register online directly and split seasonal tuition into two scheduled QR Ph installments. Seats are held for 15 minutes while you scan QR Ph and upload your receipt.',
    1
  );
  insertNews.run(
    'Competitive Squad Mon/Wed Batch Full — Waitlist Active',
    'Capacity Notice',
    addDaysYmd(today, -2),
    'Our Monday/Wednesday U15–U19 competitive batch has reached capacity; join the waitlist for priority release.',
    'Whenever an unpaid temporary hold expires or a roster spot opens, waitlisted families are notified automatically in queue order.',
    1
  );
  insertNews.run(
    'Court 3 & 4 Matte Surface Recoated for Tournament Season',
    'Facility',
    addDaysYmd(today, -15),
    'Fresh non-slip BWF-spec matte green surfacing and LED glare-free lighting installed on Chino Roces Ave.',
    'All four courts in Makati are now open for private coaching bookings and seasonal batches. Indoor non-marking court shoes remain mandatory.',
    1
  );
}
