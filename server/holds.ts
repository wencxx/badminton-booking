import { getDb } from './db.ts';
import { sendAutomatedEmail } from './notifications.ts';
import { formatMonctonDateTime, nowIso, timesOverlap } from './time.ts';

export interface BatchCapacitySummary {
  batch_id: number;
  max_capacity: number;
  confirmed_count: number;
  pending_verification_count: number;
  active_holds: number;
  waitlist_count: number;
  occupied: number;
  available_spots: number;
  is_full: boolean;
}

export function releaseExpiredHolds(): { releasedRegistrations: number; releasedBookings: number } {
  const db = getDb();
  const now = nowIso();

  const expiredRegs = db
    .prepare(
      `SELECT r.id, r.reference_code, r.batch_id, u.email, u.full_name as parent_name,
              s.full_name as student_name, p.name as program_name
       FROM registrations r
       JOIN users u ON u.id = r.parent_user_id
       JOIN students s ON s.id = r.student_id
       JOIN programs p ON p.id = r.program_id
       WHERE r.status = 'hold' AND r.hold_expires_at IS NOT NULL AND r.hold_expires_at <= ?`
    )
    .all(now) as Array<{
    id: number;
    reference_code: string;
    batch_id: number | null;
    email: string;
    parent_name: string;
    student_name: string;
    program_name: string;
  }>;

  let releasedRegistrations = 0;
  let releasedBookings = 0;

  for (const reg of expiredRegs) {
    db.prepare(
      `UPDATE registrations SET status = 'expired', hold_expires_at = NULL, updated_at = ? WHERE id = ?`
    ).run(now, reg.id);

    const bkUpdate = db
      .prepare(
        `UPDATE bookings SET status = 'expired', hold_expires_at = NULL
         WHERE registration_id = ? AND status = 'hold'`
      )
      .run(reg.id);
    releasedBookings += Number(bkUpdate.changes);
    releasedRegistrations += 1;

    sendAutomatedEmail({
      recipientEmail: reg.email,
      recipientName: reg.parent_name,
      eventType: 'hold_expired',
      subject: `Temporary hold expired — ${reg.reference_code}`,
      bodyText: `Your temporary seat hold for ${reg.student_name} (${reg.program_name}) expired at ${formatMonctonDateTime(now)} because no QR Ph payment receipt was uploaded before the deadline. You can re-register anytime if space remains.`,
      relatedRef: reg.reference_code,
    });

    if (reg.batch_id) {
      syncBatchStatus(reg.batch_id);
      const nextWait = db
        .prepare(
          `SELECT r.reference_code, u.email, u.full_name as parent_name, s.full_name as student_name, b.name as batch_name
           FROM registrations r
           JOIN users u ON u.id = r.parent_user_id
           JOIN students s ON s.id = r.student_id
           JOIN batches b ON b.id = r.batch_id
           WHERE r.batch_id = ? AND r.status = 'waitlisted'
           ORDER BY COALESCE(r.waitlist_position, 9999) ASC, r.created_at ASC
           LIMIT 1`
        )
        .get(reg.batch_id) as
        | {
            reference_code: string;
            email: string;
            parent_name: string;
            student_name: string;
            batch_name: string;
          }
        | undefined;
      if (nextWait) {
        sendAutomatedEmail({
          recipientEmail: nextWait.email,
          recipientName: nextWait.parent_name,
          eventType: 'capacity_full',
          subject: `Spot opened on ${nextWait.batch_name} — Waitlist alert`,
          bodyText: `A temporary hold just expired in ${nextWait.batch_name}. ${nextWait.student_name} is next in line (${nextWait.reference_code}). Our administrator can promote your registration or you may reply to claim the seat.`,
          relatedRef: nextWait.reference_code,
        });
      }
    }
  }

  // Also release any standalone expired booking holds
  const standalone = db
    .prepare(
      `UPDATE bookings SET status = 'expired', hold_expires_at = NULL
       WHERE status = 'hold' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?`
    )
    .run(now);
  releasedBookings += Number(standalone.changes);

  return { releasedRegistrations, releasedBookings };
}

export function getBatchCapacity(batchId: number): BatchCapacitySummary {
  const db = getDb();
  const batch = db
    .prepare('SELECT id, max_capacity FROM batches WHERE id = ?')
    .get(batchId) as { id: number; max_capacity: number } | undefined;

  if (!batch) {
    return {
      batch_id: batchId,
      max_capacity: 0,
      confirmed_count: 0,
      pending_verification_count: 0,
      active_holds: 0,
      waitlist_count: 0,
      occupied: 0,
      available_spots: 0,
      is_full: true,
    };
  }

  const now = nowIso();
  const counts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed_count,
        SUM(CASE WHEN status IN ('pending_verification', 'pending_payment') THEN 1 ELSE 0 END) as pending_verification_count,
        SUM(CASE WHEN status = 'hold' AND (hold_expires_at IS NULL OR hold_expires_at > ?) THEN 1 ELSE 0 END) as active_holds,
        SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) as waitlist_count
       FROM registrations
       WHERE batch_id = ?`
    )
    .get(now, batchId) as {
    confirmed_count: number | null;
    pending_verification_count: number | null;
    active_holds: number | null;
    waitlist_count: number | null;
  };

  const confirmed = Number(counts.confirmed_count || 0);
  const pending = Number(counts.pending_verification_count || 0);
  const holds = Number(counts.active_holds || 0);
  const waitlist = Number(counts.waitlist_count || 0);
  const occupied = confirmed + pending + holds;
  const available = Math.max(0, batch.max_capacity - occupied);

  return {
    batch_id: batchId,
    max_capacity: batch.max_capacity,
    confirmed_count: confirmed,
    pending_verification_count: pending,
    active_holds: holds,
    waitlist_count: waitlist,
    occupied,
    available_spots: available,
    is_full: available <= 0,
  };
}

export function syncBatchStatus(batchId: number): void {
  const db = getDb();
  const batch = db.prepare('SELECT status FROM batches WHERE id = ?').get(batchId) as
    | { status: string }
    | undefined;
  if (!batch || batch.status === 'archived') return;
  const cap = getBatchCapacity(batchId);
  const nextStatus = cap.is_full ? 'full' : 'open';
  if (nextStatus !== batch.status) {
    db.prepare('UPDATE batches SET status = ? WHERE id = ?').run(nextStatus, batchId);
  }
}

export function checkCoachConflict(params: {
  coachId: number;
  sessionDate: string;
  startTime: string;
  endTime: string;
  excludeBookingId?: number;
}): { conflict: boolean; reason?: string } {
  const db = getDb();
  const now = nowIso();

  // 1. Check coach blocked slots
  const blocks = db
    .prepare(
      `SELECT id, start_time, end_time, reason FROM coach_blocks
       WHERE coach_id = ? AND block_date = ?`
    )
    .all(params.coachId, params.sessionDate) as Array<{
    id: number;
    start_time: string;
    end_time: string;
    reason: string;
  }>;

  for (const b of blocks) {
    if (timesOverlap(params.startTime, params.endTime, b.start_time, b.end_time)) {
      return {
        conflict: true,
        reason: `Coach is blocked from ${b.start_time}–${b.end_time} PHT (${b.reason})`,
      };
    }
  }

  // 2. Check existing active bookings (confirmed or non-expired holds)
  const bookings = db
    .prepare(
      `SELECT id, start_time, end_time, booking_type, status
       FROM bookings
       WHERE coach_id = ? AND session_date = ?
         AND (status = 'confirmed' OR (status = 'hold' AND (hold_expires_at IS NULL OR hold_expires_at > ?)))`
    )
    .all(params.coachId, params.sessionDate, now) as Array<{
    id: number;
    start_time: string;
    end_time: string;
    booking_type: string;
    status: string;
  }>;

  for (const bk of bookings) {
    if (params.excludeBookingId && bk.id === params.excludeBookingId) continue;
    if (timesOverlap(params.startTime, params.endTime, bk.start_time, bk.end_time)) {
      return {
        conflict: true,
        reason: `Coach already has a ${bk.booking_type} booking from ${bk.start_time}–${bk.end_time} (${bk.status})`,
      };
    }
  }

  return { conflict: false };
}

export function generateReferenceCode(): string {
  const db = getDb();
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) + 1001 as next_num FROM registrations').get() as {
    next_num: number;
  };
  const suffix = Math.floor(10 + Math.random() * 89);
  return `MSC-2026-${row.next_num}${suffix}`;
}
