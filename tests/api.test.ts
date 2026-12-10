import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import { getDb, initDb } from '../server/db.ts';
import { releaseExpiredHolds } from '../server/holds.ts';
import { getMonctonTodayYmd } from '../server/time.ts';

let server: http.Server;
let baseUrl = '';
let tempDir = '';

async function req(
  urlPath: string,
  options: { method?: string; body?: unknown; cookie?: string; formData?: FormData } = {}
) {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  let body: BodyInit | undefined;
  if (options.formData) {
    body = options.formData;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const setCookie = res.headers.get('set-cookie');
  const cookie = setCookie ? setCookie.split(';')[0] : options.cookie || '';
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, cookie, contentType };
}

describe('Manila Shuttle Club — Core 12-Module API Verification', () => {
  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbc-test-'));
    process.env.FBC_DATA_DIR = tempDir;
    initDb(path.join(tempDir, 'club.db'));

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('serves public overview with programs, coaches, batches, achievements, news, and PH timezone', async () => {
    const res = await req('/api/public/overview');
    assert.equal(res.status, 200);
    const body = res.data as Record<string, unknown>;
    assert.equal(body.timezone, 'Asia/Manila');
    assert.ok(Array.isArray(body.coaches) && body.coaches.length >= 3);
    assert.ok(Array.isArray(body.programs) && body.programs.length >= 4);
    assert.ok(Array.isArray(body.batches) && body.batches.length >= 4);
  });

  it('supports parent signup, multi-child creation, policy acceptance enforcement, and full-batch waitlist', async () => {
    const signup = await req('/api/auth/register', {
      method: 'POST',
      body: {
        full_name: 'Camille Navarro',
        email: 'camille.navarro@example.ph',
        password: 'Password123!',
        phone: '+63 917 555 0177',
        accept_policy: true,
      },
    });
    assert.equal(signup.status, 201);
    const parentCookie = signup.cookie;

    // Add two children under one parent account
    const child1 = await req('/api/parent/students', {
      method: 'POST',
      cookie: parentCookie,
      body: { full_name: 'Liam Landry', date_of_birth: '2012-03-10', skill_level: 'Competitive U15' },
    });
    assert.equal(child1.status, 201);
    const child2 = await req('/api/parent/students', {
      method: 'POST',
      cookie: parentCookie,
      body: { full_name: 'Maya Landry', date_of_birth: '2015-08-22', skill_level: 'Youth Beginner' },
    });
    assert.equal(child2.status, 201);

    const list = await req('/api/parent/students', { cookie: parentCookie });
    assert.equal((list.data as { students: unknown[] }).students.length, 2);

    const child1Id = (child1.data as { student: { id: number } }).student.id;

    // Must fail without policy acceptance
    const noPolicy = await req('/api/registrations', {
      method: 'POST',
      cookie: parentCookie,
      body: { student_id: child1Id, program_id: 3, batch_id: 2, accept_policy: false },
    });
    assert.equal(noPolicy.status, 400);

    // Batch 2 (Provincial Squad) is seeded at max_capacity 2/2 -> must place on waitlist!
    const waitRes = await req('/api/registrations', {
      method: 'POST',
      cookie: parentCookie,
      body: { student_id: child1Id, program_id: 3, batch_id: 2, payment_plan: 'installment', accept_policy: true },
    });
    assert.equal(waitRes.status, 201);
    const reg = (waitRes.data as { registration: { status: string; waitlist_position: number } }).registration;
    assert.equal(reg.status, 'waitlisted');
    assert.equal(reg.waitlist_position, 2);
  });

  it('prevents coach double-booking and blocked slot overlaps in Philippine Time', async () => {
    const parentLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'parent@manilashuttle.ph', password: 'Parent123!' },
    });
    assert.equal(parentLogin.status, 200);
    const parentCookie = parentLogin.cookie;
    const today = getMonctonTodayYmd();

    // Seeded coach 1 already has a confirmed 1-on-1 booking today 15:00-16:00 -> conflict must return 409
    const dup = await req('/api/bookings', {
      method: 'POST',
      cookie: parentCookie,
      body: {
        registration_id: 5,
        coach_id: 1,
        session_date: today,
        start_time: '15:00',
        end_time: '16:00',
      },
    });
    assert.equal(dup.status, 409);

    // Seeded coach 1 is blocked today 12:00-13:30 -> overlapping booking must return 409
    const blocked = await req('/api/bookings', {
      method: 'POST',
      cookie: parentCookie,
      body: {
        registration_id: 5,
        coach_id: 1,
        session_date: today,
        start_time: '12:30',
        end_time: '13:30',
      },
    });
    assert.equal(blocked.status, 409);

    // Open slot today 10:30-11:30 must succeed
    const open = await req('/api/bookings', {
      method: 'POST',
      cookie: parentCookie,
      body: {
        registration_id: 5,
        coach_id: 1,
        session_date: today,
        start_time: '10:30',
        end_time: '11:30',
      },
    });
    assert.equal(open.status, 201);
  });

  it('auto-releases expired temporary holds and logs hold_expired email notifications', async () => {
    const db = getDb();
    // Force seeded hold registration #6 to expire in the past
    db.prepare(`UPDATE registrations SET hold_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = 6`).run();
    const swept = releaseExpiredHolds();
    assert.ok(swept.releasedRegistrations >= 1);

    const row = db.prepare('SELECT status FROM registrations WHERE id = 6').get() as { status: string };
    assert.equal(row.status, 'expired');

    const email = db
      .prepare(`SELECT * FROM email_notifications WHERE event_type = 'hold_expired' AND related_ref = 'MSC-2026-1006'`)
      .get();
    assert.ok(email);
  });

  it('handles mandatory QR Ph receipt upload, manual admin verification, attendance credit deduction, and Excel/CSV exports', async () => {
    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@manilashuttle.ph', password: 'Admin123!' },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.cookie;

    // Verify seeded pending receipt (payment #4 -> registration #4)
    const verify = await req('/api/admin/payments/4/verify', {
      method: 'POST',
      cookie: adminCookie,
      body: { decision: 'verify' },
    });
    assert.equal(verify.status, 200);
    const verifiedReg = (verify.data as { registration: { status: string } }).registration;
    assert.equal(verifiedReg.status, 'confirmed');

    // Record attendance on individual package #5 (started with 3 remaining) -> must decrement to 2
    const att = await req('/api/admin/attendance', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        registration_id: 5,
        coach_id: 1,
        session_date: getMonctonTodayYmd(),
        status: 'completed',
        deduct_session: true,
        coach_notes: 'Excellent footwork recovery.',
      },
    });
    assert.equal(att.status, 201);
    assert.equal((att.data as { registration: { sessions_remaining: number } }).registration.sessions_remaining, 2);

    // CSV export
    const csvRes = await req('/api/admin/exports/registrations?format=csv', { cookie: adminCookie });
    assert.equal(csvRes.status, 200);
    const csvText = Buffer.from(csvRes.data as ArrayBuffer).toString('utf8');
    assert.ok(csvText.includes('Reference_Code') && csvText.includes('MSC-2026-1001'));

    // Excel .xlsx export (ZIP magic header PK)
    const xlsxRes = await req('/api/admin/exports/payments?format=xlsx', { cookie: adminCookie });
    assert.equal(xlsxRes.status, 200);
    const xlsxBytes = new Uint8Array(xlsxRes.data as ArrayBuffer);
    assert.equal(xlsxBytes[0], 0x50); // 'P'
    assert.equal(xlsxBytes[1], 0x4b); // 'K'

    // SQLite backup snapshot
    const backup = await req('/api/admin/backups', { method: 'POST', cookie: adminCookie });
    assert.equal(backup.status, 201);
  });

  it('allows direct public player registration and booking lookup without Parent Portal login', async () => {
    const reg = await req('/api/public/register', {
      method: 'POST',
      body: {
        full_name: 'Paolo Mendoza',
        email: 'paolo.mendoza@example.ph',
        phone: '+63 917 555 0166',
        skill_level: 'Intermediate',
        program_id: 2,
        batch_id: 1,
        payment_plan: 'full',
        accept_policy: true,
      },
    });
    assert.equal(reg.status, 201);
    const created = reg.data as { registration: { reference_code: string; status: string } };
    assert.equal(created.registration.status, 'hold');

    const lookup = await req('/api/public/lookup', {
      method: 'POST',
      body: { reference_code: created.registration.reference_code, email: 'paolo.mendoza@example.ph' },
    });
    assert.equal(lookup.status, 200);
  });
});
