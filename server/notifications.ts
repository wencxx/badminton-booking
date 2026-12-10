import { getDb } from './db.ts';
import { nowIso } from './time.ts';

export type NotificationEventType =
  | 'registration_created'
  | 'hold_created'
  | 'hold_expired'
  | 'receipt_uploaded'
  | 'payment_verified'
  | 'payment_rejected'
  | 'installment_reminder'
  | 'schedule_updated'
  | 'capacity_full'
  | 'waitlist_joined'
  | 'waitlist_promoted';

export interface EmailDispatchParams {
  recipientEmail: string;
  recipientName: string;
  eventType: NotificationEventType;
  subject: string;
  bodyText: string;
  relatedRef?: string;
}

export function sendAutomatedEmail(params: EmailDispatchParams): number {
  const db = getDb();
  const status = process.env.SMTP_HOST ? 'sent' : 'logged_local';
  const result = db
    .prepare(
      `INSERT INTO email_notifications (
        recipient_email, recipient_name, event_type, subject, body_text, related_ref, status, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.recipientEmail,
      params.recipientName,
      params.eventType,
      params.subject,
      params.bodyText,
      params.relatedRef || '',
      status,
      nowIso()
    );
  return Number(result.lastInsertRowid);
}
