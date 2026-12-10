import * as XLSX from 'xlsx';
import { getDb } from './db.ts';
import { getBatchCapacity } from './holds.ts';

export type ExportDataset = 'students' | 'registrations' | 'payments' | 'batches' | 'attendance';

export function getExportRows(dataset: ExportDataset): Record<string, string | number | null>[] {
  const db = getDb();

  switch (dataset) {
    case 'students': {
      return db
        .prepare(
          `SELECT s.id AS Student_ID,
                  s.full_name AS Student_Name,
                  s.date_of_birth AS Date_Of_Birth,
                  s.skill_level AS Skill_Level,
                  s.racket_hand AS Racket_Hand,
                  u.full_name AS Parent_Name,
                  u.email AS Parent_Email,
                  u.phone AS Parent_Phone,
                  s.emergency_contact AS Emergency_Contact,
                  s.medical_notes AS Medical_Notes,
                  s.created_at AS Registered_At_UTC
           FROM students s
           JOIN users u ON u.id = s.parent_user_id
           ORDER BY s.id ASC`
        )
        .all() as Record<string, string | number | null>[];
    }
    case 'registrations': {
      return db
        .prepare(
          `SELECT r.reference_code AS Reference_Code,
                  s.full_name AS Student_Name,
                  u.full_name AS Parent_Name,
                  u.email AS Parent_Email,
                  p.name AS Program,
                  p.category AS Program_Category,
                  COALESCE(b.name, 'Individual Package') AS Batch_Or_Type,
                  COALESCE(b.season_name, 'Ongoing') AS Season,
                  COALESCE(c.full_name, 'Assigned Coach') AS Coach,
                  r.status AS Status,
                  r.payment_plan AS Payment_Plan,
                  r.total_fee_cad AS Total_Fee_PHP,
                  r.sessions_total AS Sessions_Total,
                  r.sessions_remaining AS Sessions_Remaining,
                  r.waitlist_position AS Waitlist_Position,
                  r.policy_version_accepted AS Policy_Version,
                  r.created_at AS Created_At_UTC
           FROM registrations r
           JOIN students s ON s.id = r.student_id
           JOIN users u ON u.id = r.parent_user_id
           JOIN programs p ON p.id = r.program_id
           LEFT JOIN batches b ON b.id = r.batch_id
           LEFT JOIN coaches c ON c.id = r.coach_id
           ORDER BY r.id DESC`
        )
        .all() as Record<string, string | number | null>[];
    }
    case 'payments': {
      return db
        .prepare(
          `SELECT pay.id AS Payment_ID,
                  r.reference_code AS Reference_Code,
                  u.full_name AS Parent_Name,
                  s.full_name AS Student_Name,
                  pay.installment_number AS Installment_No,
                  pay.total_installments AS Total_Installments,
                  pay.amount_cad AS Amount_PHP,
                  pay.due_date AS Due_Date,
                  pay.status AS Status,
                  pay.interac_reference AS QR_Ph_Reference,
                  pay.receipt_original_name AS Receipt_File,
                  pay.receipt_uploaded_at AS Receipt_Uploaded_At,
                  pay.verified_at AS Verified_At,
                  pay.rejection_reason AS Rejection_Reason
           FROM payments pay
           JOIN registrations r ON r.id = pay.registration_id
           JOIN users u ON u.id = r.parent_user_id
           JOIN students s ON s.id = r.student_id
           ORDER BY pay.due_date ASC, pay.id ASC`
        )
        .all() as Record<string, string | number | null>[];
    }
    case 'batches': {
      const batches = db
        .prepare(
          `SELECT b.id, b.season_name, b.name, p.name AS program_name, p.category,
                  lc.full_name AS lead_coach, COALESCE(ac.full_name, '') AS assistant_coach,
                  b.court_name, b.day_of_week, b.start_time, b.end_time,
                  b.start_date, b.end_date, b.max_capacity, b.fee_cad, b.status
           FROM batches b
           JOIN programs p ON p.id = b.program_id
           JOIN coaches lc ON lc.id = b.lead_coach_id
           LEFT JOIN coaches ac ON ac.id = b.assistant_coach_id
           ORDER BY b.id ASC`
        )
        .all() as Array<Record<string, string | number | null>>;

      return batches.map((b) => {
        const cap = getBatchCapacity(Number(b.id));
        return {
          Batch_ID: b.id,
          Season: b.season_name,
          Batch_Name: b.name,
          Program: b.program_name,
          Category: b.category,
          Lead_Coach: b.lead_coach,
          Assistant_Coach: b.assistant_coach,
          Court: b.court_name,
          Schedule: `${b.day_of_week} ${b.start_time}-${b.end_time} (Asia/Manila)`,
          Start_Date: b.start_date,
          End_Date: b.end_date,
          Fee_PHP: b.fee_cad,
          Max_Capacity: cap.max_capacity,
          Confirmed: cap.confirmed_count,
          Pending_Verification: cap.pending_verification_count,
          Active_Holds: cap.active_holds,
          Available_Spots: cap.available_spots,
          Waitlisted: cap.waitlist_count,
          Status: b.status,
        };
      });
    }
    case 'attendance': {
      return db
        .prepare(
          `SELECT a.id AS Record_ID,
                  a.session_date AS Session_Date,
                  r.reference_code AS Reference_Code,
                  s.full_name AS Student_Name,
                  p.name AS Program,
                  c.full_name AS Coach,
                  a.status AS Attendance_Status,
                  a.session_deducted AS Package_Credit_Deducted,
                  r.sessions_remaining AS Remaining_Balance,
                  a.coach_notes AS Coach_Notes,
                  a.recorded_at AS Recorded_At_UTC
           FROM attendance_records a
           JOIN registrations r ON r.id = a.registration_id
           JOIN students s ON s.id = a.student_id
           JOIN programs p ON p.id = r.program_id
           JOIN coaches c ON c.id = a.coach_id
           ORDER BY a.session_date DESC, a.id DESC`
        )
        .all() as Record<string, string | number | null>[];
    }
  }
}

export function buildCsv(rows: Record<string, string | number | null>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCell(row[h])).join(','));
  }
  return lines.join('\r\n');
}

export function buildXlsxBuffer(dataset: ExportDataset, rows: Record<string, string | number | null>[]): Buffer {
  const sheet = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Message: 'No records' }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, dataset.slice(0, 31));
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
