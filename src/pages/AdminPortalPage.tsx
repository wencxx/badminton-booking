import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Calendar,
  CheckSquare,
  ClipboardList,
  CreditCard,
  Download,
  FileText,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ClubMark } from '../components/ClubMark';
import {
  api,
  formatPhp,
  formatMoncton,
  formatStatusLabel,
  statusPillClass,
  type Achievement,
  type Batch,
  type ClubSettings,
  type Coach,
  type NewsPost,
  type Program,
} from '../lib/api';
import { useAuth } from '../lib/authContext';

type AdminTab =
  | 'overview'
  | 'calendar'
  | 'payments'
  | 'registrations'
  | 'programs'
  | 'attendance'
  | 'notifications'
  | 'reports'
  | 'cms'
  | 'security';

interface DashboardPayload {
  timezone: string;
  tzAbbr: string;
  todayYmd: string;
  metrics: {
    confirmed_registrations: number;
    pending_verifications: number;
    active_holds: number;
    waitlisted_students: number;
    collected_cad: number;
    awaiting_verification_cad: number;
    scheduled_cad: number;
    occupied_seats: number;
    total_seats: number;
  };
  batches: Batch[];
  pendingReceipts: Array<{
    id: number;
    reference_code: string;
    student_name: string;
    parent_name: string;
    program_name: string;
    amount_cad: number;
    interac_reference: string;
    receipt_filename: string | null;
    receipt_uploaded_at: string | null;
  }>;
  waitlistQueue: Array<{
    id: number;
    reference_code: string;
    waitlist_position: number;
    student_name: string;
    parent_name: string;
    batch_name: string;
  }>;
  dailySchedule: Array<{ date: string; label: string; confirmed: number; holds: number; blocked: number }>;
  recentEmails: Array<{ id: number; recipient_email: string; event_type: string; subject: string; sent_at: string }>;
}

function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function coachInitials(name: string): string {
  return name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function AdminPortalPage() {
  const { user, loading, logout, tzAbbr, todayYmd } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileNav, setMobileNav] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Data stores per tab
  const [dash, setDash] = useState<DashboardPayload | null>(null);
  const [calendarData, setCalendarData] = useState<{
    startDate: string;
    coaches: Coach[];
    bookings: Array<Record<string, unknown>>;
    blocks: Array<Record<string, unknown>>;
  } | null>(null);
  const [calStart, setCalStart] = useState<string>(todayYmd);
  const [calCoachFilter, setCalCoachFilter] = useState<string>('all');
  const [blockForm, setBlockForm] = useState({
    coach_id: 1,
    block_date: todayYmd,
    start_time: '13:30',
    end_time: '15:00',
    reason: 'Tournament travel',
  });
  const [selectedBooking, setSelectedBooking] = useState<Record<string, unknown> | null>(null);

  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [payFilter, setPayFilter] = useState<string>('all');
  const [previewPay, setPreviewPay] = useState<Record<string, unknown> | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [registrations, setRegistrations] = useState<Array<Record<string, unknown>>>([]);
  const [regSearch, setRegSearch] = useState('');

  const [progData, setProgData] = useState<{ programs: Program[]; batches: Batch[]; coaches: Coach[] } | null>(null);
  const [newBatch, setNewBatch] = useState({
    program_id: 2,
    season_name: 'Spring 2027',
    name: '',
    lead_coach_id: 1,
    assistant_coach_id: '',
    court_name: 'Court 1 & 2',
    day_of_week: 'Tue / Thu',
    start_time: '17:00',
    end_time: '18:30',
    max_capacity: 8,
    fee_cad: 5800,
  });
  const [newCoach, setNewCoach] = useState({
    full_name: '',
    title: 'Assistant Badminton Coach',
    nccp_level: 'PBAD Regional Coach (Level 1)',
    hourly_rate_cad: 1200,
    email: '',
    phone: '+63 917 555 0189',
    specialties: 'Junior footwork, defensive clears',
    bio: '',
  });

  const [attData, setAttData] = useState<{
    activeRegistrations: Array<Record<string, unknown>>;
    records: Array<Record<string, unknown>>;
    coaches: Array<{ id: number; full_name: string }>;
  } | null>(null);
  const [attForm, setAttForm] = useState({
    registration_id: 0,
    coach_id: 1,
    session_date: todayYmd,
    status: 'completed',
    deduct_session: true,
    coach_notes: '',
  });

  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [notifFilter, setNotifFilter] = useState('');

  const [reportDataset, setReportDataset] = useState<'students' | 'registrations' | 'payments' | 'batches' | 'attendance'>('registrations');
  const [reportPreview, setReportPreview] = useState<Array<Record<string, unknown>>>([]);

  const [cmsData, setCmsData] = useState<{
    settings: ClubSettings;
    news: NewsPost[];
    achievements: Achievement[];
    inquiries: Array<Record<string, unknown>>;
  } | null>(null);
  const [newsForm, setNewsForm] = useState({ title: '', category: 'Club News', summary: '', body: '' });
  const [achForm, setAchForm] = useState({ year: 2026, title: '', event_name: '', athlete_or_team: '', result: '1st Place', summary: '' });

  const [secData, setSecData] = useState<{
    policyAcceptances: Array<Record<string, unknown>>;
    backups: Array<Record<string, unknown>>;
  } | null>(null);

  const flash = (text: string) => {
    setErr('');
    setMsg(text);
    setTimeout(() => setMsg(''), 5000);
  };

  const loadDashboard = async () => {
    const res = await api<DashboardPayload>('/api/admin/dashboard');
    setDash(res);
  };

  const loadCalendar = async (start = calStart, coachId = calCoachFilter) => {
    const end = addDays(start, 6);
    const qs = coachId !== 'all' ? `&coachId=${coachId}` : '';
    const res = await api<{
      startDate: string;
      coaches: Coach[];
      bookings: Array<Record<string, unknown>>;
      blocks: Array<Record<string, unknown>>;
    }>(`/api/admin/calendar?startDate=${start}&endDate=${end}${qs}`);
    setCalendarData(res);
  };

  const loadPayments = async () => {
    const res = await api<{ payments: Array<Record<string, unknown>> }>('/api/admin/payments');
    setPayments(res.payments);
  };

  const loadRegistrations = async () => {
    const res = await api<{ registrations: Array<Record<string, unknown>> }>('/api/admin/registrations');
    setRegistrations(res.registrations);
  };

  const loadPrograms = async () => {
    const res = await api<{ programs: Program[]; batches: Batch[]; coaches: Coach[] }>('/api/admin/programs');
    setProgData(res);
  };

  const loadAttendance = async () => {
    const res = await api<{
      activeRegistrations: Array<Record<string, unknown>>;
      records: Array<Record<string, unknown>>;
      coaches: Array<{ id: number; full_name: string }>;
    }>('/api/admin/attendance');
    setAttData(res);
    if (res.activeRegistrations.length > 0 && !attForm.registration_id) {
      setAttForm((f) => ({ ...f, registration_id: Number(res.activeRegistrations[0].id) }));
    }
  };

  const loadNotifications = async (eventType = notifFilter) => {
    const qs = eventType ? `?eventType=${eventType}` : '';
    const res = await api<{ notifications: Array<Record<string, unknown>> }>(`/api/admin/notifications${qs}`);
    setNotifications(res.notifications);
  };

  const loadReportPreview = async (ds = reportDataset) => {
    const res = await api<{ rows: Array<Record<string, unknown>> }>(`/api/admin/exports/${ds}?format=json`);
    setReportPreview(res.rows);
  };

  const loadCms = async () => {
    const res = await api<{
      settings: ClubSettings;
      news: NewsPost[];
      achievements: Achievement[];
      inquiries: Array<Record<string, unknown>>;
    }>('/api/admin/cms');
    setCmsData(res);
  };

  const loadSecurity = async () => {
    const res = await api<{
      policyAcceptances: Array<Record<string, unknown>>;
      backups: Array<Record<string, unknown>>;
    }>('/api/admin/security');
    setSecData(res);
  };

  useEffect(() => {
    if (!loading && (!user || user.role === 'parent')) {
      navigate('/login');
      return;
    }
    if (user && (user.role === 'admin' || user.role === 'coach')) {
      void loadDashboard().catch((e) => setErr(e.message));
    }
  }, [user, loading]);

  useEffect(() => {
    if (!user || user.role === 'parent') return;
    setErr('');
    if (tab === 'overview') void loadDashboard();
    if (tab === 'calendar') void loadCalendar();
    if (tab === 'payments' && user.role === 'admin') void loadPayments();
    if (tab === 'registrations') void loadRegistrations();
    if (tab === 'programs') void loadPrograms();
    if (tab === 'attendance') void loadAttendance();
    if (tab === 'notifications') void loadNotifications();
    if (tab === 'reports' && user.role === 'admin') void loadReportPreview();
    if (tab === 'cms' && user.role === 'admin') void loadCms();
    if (tab === 'security' && user.role === 'admin') void loadSecurity();
  }, [tab, user]);

  if (loading || !user) return null;

  const isAdmin = user.role === 'admin';
  const pendingCount = dash?.metrics.pending_verifications || 0;
  const waitlistCount = dash?.metrics.waitlisted_students || 0;

  // Actions
  const handleVerifyPayment = async (payId: number, decision: 'verify' | 'reject') => {
    try {
      await api(`/api/admin/payments/${payId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ decision, rejection_reason: rejectReason }),
      });
      setPreviewPay(null);
      setRejectReason('');
      flash(decision === 'verify' ? 'QR Ph payment verified and registration confirmed.' : 'Receipt rejected; player notified by email.');
      await Promise.all([loadDashboard(), isAdmin ? loadPayments() : Promise.resolve()]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handlePromoteWaitlist = async (regId: number) => {
    try {
      await api(`/api/admin/registrations/${regId}/promote-waitlist`, { method: 'POST' });
      flash('Student promoted from waitlist with an active hold; notification email sent.');
      await Promise.all([loadDashboard(), loadRegistrations()]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleSweepHolds = async () => {
    try {
      const res = await api<{ releasedRegistrations: number; releasedBookings: number }>('/api/admin/holds/sweep', {
        method: 'POST',
      });
      flash(`Hold sweep complete: released ${res.releasedRegistrations} expired holds and ${res.releasedBookings} bookings.`);
      await Promise.all([loadDashboard(), loadRegistrations()]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleCreateBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/coach-blocks', { method: 'POST', body: JSON.stringify(blockForm) });
      flash('Coach slot blocked in Philippine Time.');
      await loadCalendar();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleDeleteBlock = async (id: number) => {
    try {
      await api(`/api/admin/coach-blocks/${id}`, { method: 'DELETE' });
      flash('Coach slot block removed.');
      await loadCalendar();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleUpdateBookingStatus = async (id: number, status: string) => {
    try {
      await api(`/api/admin/bookings/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setSelectedBooking(null);
      flash(`Booking marked ${status}; player notified.`);
      await loadCalendar();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/batches', { method: 'POST', body: JSON.stringify(newBatch) });
      setNewBatch({ ...newBatch, name: '' });
      flash('New seasonal batch created.');
      await loadPrograms();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleCreateCoach = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/coaches', { method: 'POST', body: JSON.stringify(newCoach) });
      setNewCoach({ ...newCoach, full_name: '', email: '', bio: '' });
      flash('Coach added to roster.');
      await loadPrograms();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleRecordAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/attendance', { method: 'POST', body: JSON.stringify(attForm) });
      setAttForm((f) => ({ ...f, coach_notes: '' }));
      flash('Attendance recorded and remaining package balance updated.');
      await loadAttendance();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleSendReminders = async () => {
    try {
      const res = await api<{ remindersSent: number }>('/api/admin/payments/send-reminders', { method: 'POST' });
      flash(`Sent ${res.remindersSent} automated installment reminder emails.`);
      await loadDashboard();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmsData) return;
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(cmsData.settings) });
      flash('Club settings and public website policies saved.');
      await loadCms();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleAddNews = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/news', { method: 'POST', body: JSON.stringify(newsForm) });
      setNewsForm({ title: '', category: 'Club News', summary: '', body: '' });
      flash('News announcement published to public site.');
      await loadCms();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleAddAchievement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/achievements', { method: 'POST', body: JSON.stringify(achForm) });
      setAchForm({ year: 2026, title: '', event_name: '', athlete_or_team: '', result: '1st Place', summary: '' });
      flash('Club achievement added to public site.');
      await loadCms();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleCreateBackup = async () => {
    try {
      await api('/api/admin/backups', { method: 'POST' });
      flash('SQLite database backup snapshot created.');
      await loadSecurity();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const filteredPayments = payments.filter((p) => payFilter === 'all' || p.status === payFilter);
  const filteredRegs = registrations.filter((r) => {
    const q = regSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(r.reference_code).toLowerCase().includes(q) ||
      String(r.student_name).toLowerCase().includes(q) ||
      String(r.parent_name).toLowerCase().includes(q) ||
      String(r.program_name).toLowerCase().includes(q)
    );
  });

  // Chart calculations (SVG bar chart, zero external chart chrome)
  const scheduleDays = dash?.dailySchedule || [];
  const maxDayCount = Math.max(4, ...scheduleDays.map((d) => d.confirmed + d.holds + d.blocked));

  return (
    <div className="app-frame">
      {/* LEFT SIDEBAR ON STONE-TINTED GROUND */}
      <aside className={`app-sidebar ${mobileNav ? 'open' : ''}`}>
        <Link to="/" className="app-brand">
          <ClubMark size={24} />
          <div>
            <span className="app-brand-name">Manila Shuttle</span>
            <span className="app-brand-scope">Makati Admin · {tzAbbr}</span>
          </div>
        </Link>

        <div className="app-nav-group">
          <div className="app-nav-group-label">Operations</div>
          <button
            type="button"
            className={`app-nav-btn ${tab === 'overview' ? 'active' : ''}`}
            onClick={() => {
              setTab('overview');
              setMobileNav(false);
            }}
          >
            <span className="app-nav-btn-left">
              <LayoutDashboard size={16} />
              Overview
            </span>
          </button>
          <button
            type="button"
            className={`app-nav-btn ${tab === 'calendar' ? 'active' : ''}`}
            onClick={() => {
              setTab('calendar');
              setMobileNav(false);
            }}
          >
            <span className="app-nav-btn-left">
              <Calendar size={16} />
              Coach calendars
            </span>
          </button>
          {isAdmin && (
            <button
              type="button"
              className={`app-nav-btn ${tab === 'payments' ? 'active' : ''}`}
              onClick={() => {
                setTab('payments');
                setMobileNav(false);
              }}
            >
              <span className="app-nav-btn-left">
                <CreditCard size={16} />
                Verify receipts
              </span>
              {pendingCount > 0 && <span className="app-nav-count">{pendingCount}</span>}
            </button>
          )}
          <button
            type="button"
            className={`app-nav-btn ${tab === 'registrations' ? 'active' : ''}`}
            onClick={() => {
              setTab('registrations');
              setMobileNav(false);
            }}
          >
            <span className="app-nav-btn-left">
              <ClipboardList size={16} />
              Registrations
            </span>
            {waitlistCount > 0 && <span className="app-nav-count">{waitlistCount}</span>}
          </button>
          <button
            type="button"
            className={`app-nav-btn ${tab === 'attendance' ? 'active' : ''}`}
            onClick={() => {
              setTab('attendance');
              setMobileNav(false);
            }}
          >
            <span className="app-nav-btn-left">
              <CheckSquare size={16} />
              Attendance
            </span>
          </button>
        </div>

        <div className="app-nav-group">
          <div className="app-nav-group-label">Club &amp; System</div>
          <button
            type="button"
            className={`app-nav-btn ${tab === 'programs' ? 'active' : ''}`}
            onClick={() => {
              setTab('programs');
              setMobileNav(false);
            }}
          >
            <span className="app-nav-btn-left">
              <Layers size={16} />
              Programs &amp; coaches
            </span>
          </button>
          <button
            type="button"
            className={`app-nav-btn ${tab === 'notifications' ? 'active' : ''}`}
            onClick={() => {
              setTab('notifications');
              setMobileNav(false);
            }}
          >
            <span className="app-nav-btn-left">
              <Mail size={16} />
              Email log
            </span>
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                className={`app-nav-btn ${tab === 'reports' ? 'active' : ''}`}
                onClick={() => {
                  setTab('reports');
                  setMobileNav(false);
                }}
              >
                <span className="app-nav-btn-left">
                  <Download size={16} />
                  Exports &amp; reports
                </span>
              </button>
              <button
                type="button"
                className={`app-nav-btn ${tab === 'cms' ? 'active' : ''}`}
                onClick={() => {
                  setTab('cms');
                  setMobileNav(false);
                }}
              >
                <span className="app-nav-btn-left">
                  <FileText size={16} />
                  Website CMS
                </span>
              </button>
              <button
                type="button"
                className={`app-nav-btn ${tab === 'security' ? 'active' : ''}`}
                onClick={() => {
                  setTab('security');
                  setMobileNav(false);
                }}
              >
                <span className="app-nav-btn-left">
                  <ShieldCheck size={16} />
                  Security &amp; backups
                </span>
              </button>
            </>
          )}
        </div>

        <div className="app-sidebar-foot">
          <div className="app-user-row">
            <strong>{user.full_name}</strong>
            <span>{user.role === 'admin' ? 'Club Administrator' : 'BWF/PBAD Coach'}</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <Link to="/" className="btn btn-sm" style={{ flex: 1 }}>
              Public site
            </Link>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Sign out"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {/* 48px TOP BAR ON SAME GROUND */}
      <header className="app-topbar">
        <div className="app-topbar-left">
          <button
            type="button"
            className="app-mobile-nav-btn"
            onClick={() => setMobileNav((v) => !v)}
            aria-label="Toggle menu"
          >
            {mobileNav ? <X size={16} /> : <Menu size={16} />}
            Menu
          </button>
          <span>Makati City, Philippines · {dash?.timezone || 'Asia/Manila'} ({tzAbbr})</span>
        </div>
        <div className="app-topbar-right">
          <span>Today: {dash?.todayYmd || todayYmd}</span>
          {isAdmin && (
            <button type="button" className="btn btn-sm" onClick={handleSweepHolds}>
              Sweep expired holds
            </button>
          )}
        </div>
      </header>

      {/* INSET WHITE SHEET */}
      <main className="app-sheet-wrap">
        <div className="app-sheet">
          {err && (
            <div className="pub-alert-err" style={{ borderRadius: 6 }}>
              {err}
            </div>
          )}
          {msg && (
            <div className="pub-alert-ok" style={{ borderRadius: 6 }}>
              {msg}
            </div>
          )}

          {/* ==============================================================
              TAB 1: OVERVIEW DASHBOARD
              ============================================================== */}
          {tab === 'overview' && dash && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Club operations overview</h1>
                  <p className="app-finding">
                    {dash.metrics.pending_verifications} QR Ph receipt awaiting manual verification,{' '}
                    {dash.metrics.active_holds} active temporary seat hold, and {dash.metrics.waitlisted_students}{' '}
                    athlete on the Competitive Squad waitlist.
                  </p>
                </div>
                <div className="app-actions">
                  <button type="button" className="btn" onClick={() => setTab('calendar')}>
                    Open coach calendars
                  </button>
                  {isAdmin && (
                    <button type="button" className="btn btn-primary" onClick={() => setTab('payments')}>
                      Review QR Ph queue
                    </button>
                  )}
                </div>
              </div>

              <div className="app-overview-grid">
                <div className="app-main-col">
                  {/* Hairline-divided 4-col KPI strip (lead figure 30px) */}
                  <div className="kpi-strip">
                    <div className="kpi-cell">
                      <div className="kpi-label">Verified tuition</div>
                      <div className="kpi-value kpi-value-lead">{formatPhp(dash.metrics.collected_cad)}</div>
                      <div className="kpi-sub good">
                        +{formatPhp(dash.metrics.awaiting_verification_cad)} pending review
                      </div>
                    </div>
                    <div className="kpi-cell">
                      <div className="kpi-label">Confirmed enrollments</div>
                      <div className="kpi-value">{dash.metrics.confirmed_registrations}</div>
                      <div className="kpi-sub">{dash.metrics.active_holds} active 15-min holds</div>
                    </div>
                    <div className="kpi-cell">
                      <div className="kpi-label">Batch seat utilization</div>
                      <div className="kpi-value">
                        {dash.metrics.occupied_seats}{' '}
                        <span style={{ fontSize: 15, color: 'var(--app-muted)', fontWeight: 400 }}>
                          / {dash.metrics.total_seats}
                        </span>
                      </div>
                      <div className="kpi-sub">{dash.metrics.waitlisted_students} waitlisted</div>
                    </div>
                    <div className="kpi-cell">
                      <div className="kpi-label">Scheduled installments</div>
                      <div className="kpi-value">{formatPhp(dash.metrics.scheduled_cad)}</div>
                      <div className="kpi-sub">Remaining PHP receivable</div>
                    </div>
                  </div>

                  {/* Custom SVG 7-day Court Load Chart (brand court green #456f3a) */}
                  <section className="panel">
                    <div className="panel-header">
                      <div>
                        <h2 className="panel-title">7-day court schedule load</h2>
                        <span className="panel-sub">Confirmed bookings, temporary holds &amp; coach blocks ({tzAbbr})</span>
                      </div>
                      <div style={{ display: 'flex', gap: 14, fontSize: 12.5, color: 'var(--app-muted)' }}>
                        <span>
                          <span style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--app-chart-1)', marginRight: 5 }} />
                          Confirmed
                        </span>
                        <span>
                          <span style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--app-chart-3)', marginRight: 5 }} />
                          Hold
                        </span>
                        <span>
                          <span style={{ display: 'inline-block', width: 10, height: 10, background: '#c9c5bb', marginRight: 5 }} />
                          Blocked
                        </span>
                      </div>
                    </div>
                    <svg viewBox="0 0 680 185" width="100%" height="185" role="img" aria-label="7-day coaching sessions chart">
                      {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
                        const y = 148 - t * 124;
                        const val = Math.round(maxDayCount * t);
                        return (
                          <g key={idx}>
                            <line x1="36" y1={y} x2="664" y2={y} stroke={idx === 0 ? '#cbc8be' : '#eeece5'} strokeWidth="1" />
                            <text x="28" y={y + 4} textAnchor="end" fontSize="11" fill="#5b5550">
                              {val}
                            </text>
                          </g>
                        );
                      })}
                      {scheduleDays.map((d, i) => {
                        const colW = 620 / Math.max(1, scheduleDays.length);
                        const x = 44 + i * colW + colW * 0.22;
                        const barW = Math.min(34, colW * 0.56);
                        const hConf = (d.confirmed / maxDayCount) * 124;
                        const hHold = (d.holds / maxDayCount) * 124;
                        const hBlk = (d.blocked / maxDayCount) * 124;
                        return (
                          <g key={d.date}>
                            <rect x={x} y={148 - hConf} width={barW} height={hConf} fill="#456f3a" />
                            <rect x={x} y={148 - hConf - hHold} width={barW} height={hHold} fill="#9a6814" />
                            <rect x={x} y={148 - hConf - hHold - hBlk} width={barW} height={hBlk} fill="#c9c5bb" />
                            <text x={x + barW / 2} y="168" textAnchor="middle" fontSize="11.5" fill="#5b5550">
                              {d.label}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </section>

                  {/* Batch Capacity & Waitlist */}
                  <section className="panel">
                    <div className="panel-header">
                      <h2 className="panel-title">Batch capacity &amp; waitlist control</h2>
                      <button type="button" className="btn btn-sm" onClick={() => setTab('programs')}>
                        Edit batches
                      </button>
                    </div>
                    <div className="table-wrap">
                      <table className="app-table">
                        <thead>
                          <tr>
                            <th>Batch</th>
                            <th>Lead coach</th>
                            <th>Schedule ({tzAbbr})</th>
                            <th style={{ width: 130 }}>Occupancy</th>
                            <th className="num">Waitlist</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dash.batches.map((b) => {
                            const pct = Math.min(100, Math.round((b.capacity.occupied / Math.max(1, b.capacity.max_capacity)) * 100));
                            return (
                              <tr key={b.id}>
                                <td>
                                  <div style={{ fontWeight: 500 }}>{b.name}</div>
                                  <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{b.season_name}</div>
                                </td>
                                <td>{b.lead_coach_name}</td>
                                <td className="tabular" style={{ fontSize: 13 }}>
                                  {b.day_of_week} {b.start_time}–{b.end_time}
                                </td>
                                <td>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                                    <span className="tabular">
                                      {b.capacity.occupied}/{b.capacity.max_capacity}
                                    </span>
                                    <span style={{ color: 'var(--app-muted)' }}>{pct}%</span>
                                  </div>
                                  <div className="cap-bar">
                                    <div className={`cap-bar-fill ${b.capacity.is_full ? 'full' : ''}`} style={{ width: `${pct}%` }} />
                                  </div>
                                </td>
                                <td className="num">{b.capacity.waitlist_count}</td>
                                <td>
                                  <span className={statusPillClass(b.status)}>{formatStatusLabel(b.status)}</span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>

                {/* RIGHT RAIL */}
                <aside className="app-rail-col">
                  <div>
                    <h2 className="rail-heading">QR Ph receipts awaiting review</h2>
                    <div className="panel" style={{ display: 'grid', gap: 12 }}>
                      {dash.pendingReceipts.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--app-muted)' }}>
                          All uploaded receipts have been verified.
                        </p>
                      ) : (
                        dash.pendingReceipts.map((r) => (
                          <div key={r.id} style={{ paddingBottom: 10, borderBottom: '1px solid var(--app-rule)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                              <strong style={{ fontSize: 13.5 }}>{r.student_name}</strong>
                              <span className="tabular" style={{ fontWeight: 600 }}>
                                {formatPhp(r.amount_cad)}
                              </span>
                            </div>
                            <div style={{ fontSize: 12.5, color: 'var(--app-muted)', margin: '2px 0 8px' }}>
                              {r.reference_code} · Ref {r.interac_reference}
                            </div>
                            {isAdmin && (
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleVerifyPayment(r.id, 'verify')}
                                >
                                  Verify now
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => {
                                    setPreviewPay(r);
                                    setTab('payments');
                                  }}
                                >
                                  Inspect
                                </button>
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div>
                    <h2 className="rail-heading">Waitlist queue</h2>
                    <div className="panel" style={{ display: 'grid', gap: 10 }}>
                      {dash.waitlistQueue.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--app-muted)' }}>No students currently waitlisted.</p>
                      ) : (
                        dash.waitlistQueue.map((w) => (
                          <div key={w.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <div>
                              <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                                #{w.waitlist_position} {w.student_name}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{w.batch_name}</div>
                            </div>
                            {isAdmin && (
                              <button type="button" className="btn btn-sm" onClick={() => handlePromoteWaitlist(w.id)}>
                                Promote
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div>
                    <h2 className="rail-heading">Recent automated emails</h2>
                    <div className="panel" style={{ display: 'grid', gap: 8 }}>
                      {dash.recentEmails.slice(0, 4).map((em) => (
                        <div key={em.id} style={{ fontSize: 12.5, paddingBottom: 8, borderBottom: '1px solid var(--app-rule)' }}>
                          <div style={{ fontWeight: 500 }}>{em.subject}</div>
                          <div style={{ color: 'var(--app-muted)' }}>{em.recipient_email}</div>
                        </div>
                      ))}
                      <button type="button" className="btn btn-sm" onClick={() => setTab('notifications')}>
                        View all sent records
                      </button>
                    </div>
                  </div>
                </aside>
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 2: COACH CALENDARS & SLOT BLOCKING (SIGNATURE ELEMENT)
              ============================================================== */}
          {tab === 'calendar' && calendarData && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Coach calendars &amp; slot blocking</h1>
                  <p className="app-finding">
                    Separate coach schedules in Philippine local time ({tzAbbr}) with conflict prevention and click-to-review bookings.
                  </p>
                </div>
                <div className="app-actions">
                  <select
                    className="select"
                    style={{ height: 34 }}
                    value={calCoachFilter}
                    onChange={(e) => {
                      setCalCoachFilter(e.target.value);
                      void loadCalendar(calStart, e.target.value);
                    }}
                  >
                    <option value="all">All coaches</option>
                    {calendarData.coaches.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.full_name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const prev = addDays(calStart, -7);
                      setCalStart(prev);
                      void loadCalendar(prev, calCoachFilter);
                    }}
                  >
                    Prev 7 days
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const next = addDays(calStart, 7);
                      setCalStart(next);
                      void loadCalendar(next, calCoachFilter);
                    }}
                  >
                    Next 7 days
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 14, fontSize: 12.5, color: 'var(--app-muted)' }}>
                <span>
                  <span style={{ display: 'inline-block', width: 12, height: 10, background: '#e9f2e6', borderLeft: '3px solid #456f3a', marginRight: 5 }} />
                  Confirmed 1-on-1
                </span>
                <span>
                  <span style={{ display: 'inline-block', width: 12, height: 10, background: '#eaf0f6', borderLeft: '3px solid #2f6c8a', marginRight: 5 }} />
                  Group batch
                </span>
                <span>
                  <span style={{ display: 'inline-block', width: 12, height: 10, background: '#fffaf0', border: '1px dashed #8f4a0c', marginRight: 5 }} />
                  Temporary hold
                </span>
                <span>
                  <span style={{ display: 'inline-block', width: 12, height: 10, background: '#e7e5de', border: '1px solid #cbc8be', marginRight: 5 }} />
                  Blocked slot
                </span>
              </div>

              {/* 7-day timeline matrix */}
              <div className="cal-matrix" style={{ marginBottom: 20 }}>
                <div className="cal-grid">
                  <div className="cal-head-cell">Coach ({tzAbbr})</div>
                  {Array.from({ length: 7 }).map((_, idx) => {
                    const ymd = addDays(calStart, idx);
                    const isToday = ymd === todayYmd;
                    return (
                      <div key={ymd} className={`cal-head-cell tabular ${isToday ? 'today' : ''}`}>
                        {ymd} {isToday ? '· Today' : ''}
                      </div>
                    );
                  })}

                  {calendarData.coaches
                    .filter((c) => calCoachFilter === 'all' || String(c.id) === calCoachFilter)
                    .map((coach) => (
                      <React.Fragment key={coach.id}>
                        <div className="cal-coach-cell">
                          <span
                            className="avatar-badge"
                            style={{
                              background: `hsl(${coach.avatar_hue}, 38%, 90%)`,
                              color: `hsl(${coach.avatar_hue}, 45%, 24%)`,
                            }}
                          >
                            {coachInitials(coach.full_name)}
                          </span>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{coach.full_name}</div>
                            <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{formatPhp(coach.hourly_rate_cad)}/hr</div>
                          </div>
                        </div>

                        {Array.from({ length: 7 }).map((_, idx) => {
                          const ymd = addDays(calStart, idx);
                          const dayBookings = calendarData.bookings.filter(
                            (b) => Number(b.coach_id) === coach.id && String(b.session_date) === ymd && b.status !== 'cancelled' && b.status !== 'expired'
                          );
                          const dayBlocks = calendarData.blocks.filter(
                            (bl) => Number(bl.coach_id) === coach.id && String(bl.block_date) === ymd
                          );
                          return (
                            <div key={ymd} className="cal-day-cell">
                              {dayBookings.map((bk) => {
                                const cls =
                                  bk.status === 'hold'
                                    ? 'cal-event cal-event-hold'
                                    : bk.booking_type === 'group'
                                      ? 'cal-event cal-event-group'
                                      : 'cal-event cal-event-individual';
                                return (
                                  <button
                                    key={String(bk.id)}
                                    type="button"
                                    className={cls}
                                    onClick={() => setSelectedBooking(bk)}
                                  >
                                    <div className="tabular" style={{ fontWeight: 600 }}>
                                      {String(bk.start_time)}–{String(bk.end_time)}
                                    </div>
                                    <div>{String(bk.student_name || bk.batch_name || 'Session')}</div>
                                  </button>
                                );
                              })}
                              {dayBlocks.map((bl) => (
                                <div key={String(bl.id)} className="cal-event cal-event-block">
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span className="tabular" style={{ fontWeight: 600 }}>
                                      {String(bl.start_time)}–{String(bl.end_time)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteBlock(Number(bl.id))}
                                      style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 11, color: 'var(--app-negative)' }}
                                      title="Unblock slot"
                                    >
                                      ×
                                    </button>
                                  </div>
                                  <div>{String(bl.reason)}</div>
                                </div>
                              ))}
                            </div>
                          );
                        })}
                      </React.Fragment>
                    ))}
                </div>
              </div>

              {/* Block a coach slot form */}
              <form className="panel" onSubmit={handleCreateBlock}>
                <h2 className="panel-title" style={{ marginBottom: 12 }}>
                  Block coach availability slot ({tzAbbr})
                </h2>
                <div className="form-grid-3">
                  <div className="field">
                    <label>Coach</label>
                    <select
                      className="select"
                      value={blockForm.coach_id}
                      onChange={(e) => setBlockForm({ ...blockForm, coach_id: Number(e.target.value) })}
                    >
                      {calendarData.coaches.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Date ({tzAbbr})</label>
                    <input
                      type="date"
                      className="input"
                      value={blockForm.block_date}
                      onChange={(e) => setBlockForm({ ...blockForm, block_date: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Reason</label>
                    <input
                      className="input"
                      required
                      value={blockForm.reason}
                      onChange={(e) => setBlockForm({ ...blockForm, reason: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Start time</label>
                    <input
                      type="time"
                      className="input"
                      value={blockForm.start_time}
                      onChange={(e) => setBlockForm({ ...blockForm, start_time: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>End time</label>
                    <input
                      type="time"
                      className="input"
                      value={blockForm.end_time}
                      onChange={(e) => setBlockForm({ ...blockForm, end_time: e.target.value })}
                    />
                  </div>
                  <div className="field" style={{ justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary">
                      Block slot
                    </button>
                  </div>
                </div>
              </form>
            </>
          )}

          {/* ==============================================================
              TAB 3: INTERAC PAYMENTS & INSTALLMENT VERIFICATION
              ============================================================== */}
          {tab === 'payments' && isAdmin && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">QR Ph payments &amp; installments</h1>
                  <p className="app-finding">
                    Inspect uploaded GCash, Maya, and bank QR Ph receipts, verify transfers manually, and trigger automated installment reminders.
                  </p>
                </div>
                <div className="app-actions">
                  <button type="button" className="btn" onClick={handleSendReminders}>
                    Send installment reminders
                  </button>
                </div>
              </div>

              <div className="app-tabs">
                {['all', 'pending_verification', 'unpaid', 'overdue', 'verified', 'rejected'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`app-tab ${payFilter === st ? 'active' : ''}`}
                    onClick={() => setPayFilter(st)}
                  >
                    {st === 'all' ? 'All payments' : formatStatusLabel(st)}
                  </button>
                ))}
              </div>

              <div className="table-wrap">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Player &amp; Contact</th>
                      <th>Installment</th>
                      <th>Due date</th>
                      <th className="num">Amount</th>
                      <th>QR Ph Ref</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPayments.map((p) => (
                      <tr key={String(p.id)}>
                        <td className="tabular" style={{ fontWeight: 500 }}>
                          {String(p.reference_code)}
                        </td>
                        <td>
                          <div style={{ fontWeight: 500 }}>{String(p.student_name)}</div>
                          <div style={{ fontSize: 12.5, color: 'var(--app-muted)' }}>{String(p.parent_name)}</div>
                        </td>
                        <td>
                          {String(p.installment_number)}/{String(p.total_installments)}
                        </td>
                        <td className="tabular">{String(p.due_date)}</td>
                        <td className="num">{formatPhp(Number(p.amount_cad))}</td>
                        <td className="tabular">{String(p.interac_reference || '—')}</td>
                        <td>
                          <span className={statusPillClass(String(p.status))}>{formatStatusLabel(String(p.status))}</span>
                        </td>
                        <td>
                          {p.receipt_filename ? (
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => setPreviewPay(p)}>
                              Review receipt
                            </button>
                          ) : (
                            <span style={{ fontSize: 12.5, color: 'var(--app-muted)' }}>No upload yet</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 4: REGISTRATIONS, HOLDS & WAITLIST
              ============================================================== */}
          {tab === 'registrations' && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Registrations &amp; waitlist</h1>
                  <p className="app-finding">
                    Monitor confirmed enrollments, temporary 15-minute seat holds, expired releases, and batch waitlist order.
                  </p>
                </div>
                <div className="app-actions">
                  <input
                    className="input"
                    style={{ width: 250, height: 34 }}
                    placeholder="Search ref, player, email…"
                    value={regSearch}
                    onChange={(e) => setRegSearch(e.target.value)}
                  />
                  {isAdmin && (
                    <button type="button" className="btn" onClick={handleSweepHolds}>
                      Release expired holds
                    </button>
                  )}
                </div>
              </div>

              <div className="table-wrap">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Player &amp; Contact</th>
                      <th>Program / Batch</th>
                      <th>Status</th>
                      <th className="num">Credits left</th>
                      <th className="num">Fee</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRegs.map((r) => (
                      <tr key={String(r.id)}>
                        <td className="tabular" style={{ fontWeight: 500 }}>
                          {String(r.reference_code)}
                        </td>
                        <td>
                          <div style={{ fontWeight: 500 }}>{String(r.student_name)}</div>
                          <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{String(r.parent_name)}</div>
                        </td>
                        <td>
                          <div>{String(r.program_name)}</div>
                          <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>
                            {String(r.batch_name || `Coach: ${r.coach_name || 'Assigned'}`)}
                          </div>
                        </td>
                        <td>
                          <span className={statusPillClass(String(r.status))}>
                            {formatStatusLabel(String(r.status))}
                            {r.waitlist_position ? ` #${r.waitlist_position}` : ''}
                          </span>
                          {r.hold_expires_at ? (
                            <div style={{ fontSize: 11.5, color: 'var(--app-warning)', marginTop: 2 }}>
                              Expires {formatMoncton(String(r.hold_expires_at))}
                            </div>
                          ) : null}
                        </td>
                        <td className="num">
                          {String(r.sessions_remaining)} / {String(r.sessions_total)}
                        </td>
                        <td className="num">{formatPhp(Number(r.total_fee_cad))}</td>
                        <td>
                          {isAdmin && r.status === 'waitlisted' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => handlePromoteWaitlist(Number(r.id))}
                            >
                              Promote
                            </button>
                          )}
                          {isAdmin && r.status !== 'cancelled' && r.status !== 'waitlisted' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={async () => {
                                await api(`/api/admin/registrations/${r.id}/status`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ status: 'cancelled' }),
                                });
                                flash(`Registration ${r.reference_code} cancelled.`);
                                await loadRegistrations();
                              }}
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 5: PROGRAMS, BATCHES & COACH MANAGEMENT
              ============================================================== */}
          {tab === 'programs' && progData && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Training programs, batches &amp; coaches</h1>
                  <p className="app-finding">
                    Configure Individual, Seasonal, Competitive, and Summer cohorts, assign group coaches, and enforce court capacity limits.
                  </p>
                </div>
              </div>

              <div style={{ display: 'grid', gap: 18 }}>
                <section className="panel">
                  <h2 className="panel-title" style={{ marginBottom: 12 }}>
                    Active programs ({progData.programs.length})
                  </h2>
                  <div className="table-wrap">
                    <table className="app-table">
                      <thead>
                        <tr>
                          <th>Program</th>
                          <th>Category</th>
                          <th>Skill range</th>
                          <th className="num">Sessions</th>
                          <th className="num">Fee</th>
                          <th>Installments</th>
                        </tr>
                      </thead>
                      <tbody>
                        {progData.programs.map((p) => (
                          <tr key={p.id}>
                            <td style={{ fontWeight: 500 }}>{p.name}</td>
                            <td>
                              <span className="pill pill-neu">{formatStatusLabel(p.category)}</span>
                            </td>
                            <td>{p.skill_range}</td>
                            <td className="num">{p.sessions_included}</td>
                            <td className="num">{formatPhp(p.fee_cad)}</td>
                            <td>{p.allow_installments ? `${p.installment_count} payments` : 'Full only'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {isAdmin && (
                  <div className="form-grid-2">
                    <form className="panel" onSubmit={handleCreateBatch} style={{ display: 'grid', gap: 12 }}>
                      <h2 className="panel-title">Create new seasonal batch</h2>
                      <div className="field">
                        <label>Program</label>
                        <select
                          className="select"
                          value={newBatch.program_id}
                          onChange={(e) => setNewBatch({ ...newBatch, program_id: Number(e.target.value) })}
                        >
                          {progData.programs
                            .filter((p) => p.category !== 'individual')
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </select>
                      </div>
                      <div className="form-grid-2">
                        <div className="field">
                          <label>Season</label>
                          <input
                            className="input"
                            required
                            value={newBatch.season_name}
                            onChange={(e) => setNewBatch({ ...newBatch, season_name: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>Batch name</label>
                          <input
                            className="input"
                            required
                            placeholder="Spring Foundations — Mon 17:00"
                            value={newBatch.name}
                            onChange={(e) => setNewBatch({ ...newBatch, name: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>Lead coach</label>
                          <select
                            className="select"
                            value={newBatch.lead_coach_id}
                            onChange={(e) => setNewBatch({ ...newBatch, lead_coach_id: Number(e.target.value) })}
                          >
                            {progData.coaches.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.full_name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label>Assistant coach</label>
                          <select
                            className="select"
                            value={newBatch.assistant_coach_id}
                            onChange={(e) => setNewBatch({ ...newBatch, assistant_coach_id: e.target.value })}
                          >
                            <option value="">None</option>
                            {progData.coaches.map((c) => (
                              <option key={c.id} value={String(c.id)}>
                                {c.full_name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label>Max capacity</label>
                          <input
                            type="number"
                            min={1}
                            className="input"
                            value={newBatch.max_capacity}
                            onChange={(e) => setNewBatch({ ...newBatch, max_capacity: Number(e.target.value) })}
                          />
                        </div>
                        <div className="field">
                          <label>Fee (PHP)</label>
                          <input
                            type="number"
                            min={1}
                            className="input"
                            value={newBatch.fee_cad}
                            onChange={(e) => setNewBatch({ ...newBatch, fee_cad: Number(e.target.value) })}
                          />
                        </div>
                      </div>
                      <button type="submit" className="btn btn-primary">
                        Create batch
                      </button>
                    </form>

                    <form className="panel" onSubmit={handleCreateCoach} style={{ display: 'grid', gap: 12 }}>
                      <h2 className="panel-title">Add coaching staff member</h2>
                      <div className="form-grid-2">
                        <div className="field">
                          <label>Coach full name</label>
                          <input
                            className="input"
                            required
                            value={newCoach.full_name}
                            onChange={(e) => setNewCoach({ ...newCoach, full_name: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>Title</label>
                          <input
                            className="input"
                            required
                            value={newCoach.title}
                            onChange={(e) => setNewCoach({ ...newCoach, title: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>Certification (BWF / PBAD)</label>
                          <input
                            className="input"
                            value={newCoach.nccp_level}
                            onChange={(e) => setNewCoach({ ...newCoach, nccp_level: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>Hourly rate (PHP)</label>
                          <input
                            type="number"
                            className="input"
                            value={newCoach.hourly_rate_cad}
                            onChange={(e) => setNewCoach({ ...newCoach, hourly_rate_cad: Number(e.target.value) })}
                          />
                        </div>
                        <div className="field">
                          <label>Email</label>
                          <input
                            type="email"
                            className="input"
                            required
                            value={newCoach.email}
                            onChange={(e) => setNewCoach({ ...newCoach, email: e.target.value })}
                          />
                        </div>
                        <div className="field">
                          <label>Specialties</label>
                          <input
                            className="input"
                            value={newCoach.specialties}
                            onChange={(e) => setNewCoach({ ...newCoach, specialties: e.target.value })}
                          />
                        </div>
                      </div>
                      <div className="field">
                        <label>Short bio</label>
                        <textarea
                          className="textarea"
                          value={newCoach.bio}
                          onChange={(e) => setNewCoach({ ...newCoach, bio: e.target.value })}
                        />
                      </div>
                      <button type="submit" className="btn btn-primary">
                        Add coach
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 6: ATTENDANCE & SESSION PACKAGE TRACKING
              ============================================================== */}
          {tab === 'attendance' && attData && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Attendance &amp; session balances</h1>
                  <p className="app-finding">
                    Record attendance and session completion; marking a session deducted atomically updates remaining package balances.
                  </p>
                </div>
              </div>

              <div className="app-overview-grid">
                <section className="panel">
                  <h2 className="panel-title" style={{ marginBottom: 12 }}>
                    Recorded sessions ({attData.records.length})
                  </h2>
                  <div className="table-wrap">
                    <table className="app-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Student</th>
                          <th>Program</th>
                          <th>Coach</th>
                          <th>Status</th>
                          <th className="num">Balance left</th>
                        </tr>
                      </thead>
                      <tbody>
                        {attData.records.map((rec) => (
                          <tr key={String(rec.id)}>
                            <td className="tabular">{String(rec.session_date)}</td>
                            <td style={{ fontWeight: 500 }}>{String(rec.student_name)}</td>
                            <td>
                              <div>{String(rec.program_name)}</div>
                              {rec.coach_notes ? (
                                <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{String(rec.coach_notes)}</div>
                              ) : null}
                            </td>
                            <td>{String(rec.coach_name)}</td>
                            <td>
                              <span className={statusPillClass(String(rec.status))}>{formatStatusLabel(String(rec.status))}</span>
                            </td>
                            <td className="num">
                              {String(rec.sessions_remaining)} / {String(rec.sessions_total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <form className="panel" onSubmit={handleRecordAttendance} style={{ display: 'grid', gap: 12 }}>
                  <h2 className="panel-title">Log session attendance</h2>
                  <div className="field">
                    <label>Confirmed student registration</label>
                    <select
                      className="select"
                      value={attForm.registration_id}
                      onChange={(e) => setAttForm({ ...attForm, registration_id: Number(e.target.value) })}
                    >
                      {attData.activeRegistrations.map((r) => (
                        <option key={String(r.id)} value={String(r.id)}>
                          {String(r.student_name)} — {String(r.program_name)} ({String(r.sessions_remaining)} left)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Coach</label>
                    <select
                      className="select"
                      value={attForm.coach_id}
                      onChange={(e) => setAttForm({ ...attForm, coach_id: Number(e.target.value) })}
                    >
                      {attData.coaches.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Session date ({tzAbbr})</label>
                    <input
                      type="date"
                      className="input"
                      value={attForm.session_date}
                      onChange={(e) => setAttForm({ ...attForm, session_date: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Status</label>
                    <select
                      className="select"
                      value={attForm.status}
                      onChange={(e) => setAttForm({ ...attForm, status: e.target.value })}
                    >
                      <option value="completed">Completed (1-on-1 / package)</option>
                      <option value="present">Present (group batch)</option>
                      <option value="absent">Absent</option>
                      <option value="excused">Excused (no credit deducted)</option>
                    </select>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
                    <input
                      type="checkbox"
                      checked={attForm.deduct_session}
                      onChange={(e) => setAttForm({ ...attForm, deduct_session: e.target.checked })}
                    />
                    Deduct 1 session credit from remaining package balance
                  </label>
                  <div className="field">
                    <label>Coach notes</label>
                    <textarea
                      className="textarea"
                      placeholder="Technical drill notes for session log…"
                      value={attForm.coach_notes}
                      onChange={(e) => setAttForm({ ...attForm, coach_notes: e.target.value })}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary">
                    Record attendance
                  </button>
                </form>
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 7: AUTOMATED EMAIL NOTIFICATIONS LOG
              ============================================================== */}
          {tab === 'notifications' && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Automated email notifications</h1>
                  <p className="app-finding">
                    Sent record ledger for registration, QR Ph receipt verification, installment reminders, hold expiry, and waitlist alerts.
                  </p>
                </div>
                <div className="app-actions">
                  <select
                    className="select"
                    style={{ height: 34 }}
                    value={notifFilter}
                    onChange={(e) => {
                      setNotifFilter(e.target.value);
                      void loadNotifications(e.target.value);
                    }}
                  >
                    <option value="">All event types</option>
                    <option value="hold_created">Hold created</option>
                    <option value="hold_expired">Hold expired</option>
                    <option value="receipt_uploaded">Receipt uploaded</option>
                    <option value="payment_verified">Payment verified</option>
                    <option value="payment_rejected">Payment rejected</option>
                    <option value="installment_reminder">Installment reminder</option>
                    <option value="waitlist_joined">Waitlist joined</option>
                    <option value="waitlist_promoted">Waitlist promoted</option>
                    <option value="schedule_updated">Schedule updated</option>
                  </select>
                </div>
              </div>

              <div className="table-wrap">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th>Sent ({tzAbbr})</th>
                      <th>Event</th>
                      <th>Recipient</th>
                      <th>Subject &amp; Body</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {notifications.map((n) => (
                      <tr key={String(n.id)}>
                        <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                          {formatMoncton(String(n.sent_at))}
                        </td>
                        <td>
                          <span className="pill pill-neu">{formatStatusLabel(String(n.event_type))}</span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 500 }}>{String(n.recipient_name)}</div>
                          <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{String(n.recipient_email)}</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 500 }}>{String(n.subject)}</div>
                          <div style={{ fontSize: 12.5, color: 'var(--app-muted)' }}>{String(n.body_text)}</div>
                        </td>
                        <td>
                          <span className={statusPillClass(String(n.status))}>{formatStatusLabel(String(n.status))}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 8: REPORTING & DATA EXPORTS (EXCEL & CSV)
              ============================================================== */}
          {tab === 'reports' && isAdmin && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Reporting &amp; data exports</h1>
                  <p className="app-finding">
                    Download clean Excel (.xlsx) or CSV records for students, registrations, QR Ph payments, batches, and attendance.
                  </p>
                </div>
                <div className="app-actions">
                  <a href={`/api/admin/exports/${reportDataset}?format=csv`} className="btn">
                    <Download size={14} />
                    Download CSV
                  </a>
                  <a href={`/api/admin/exports/${reportDataset}?format=xlsx`} className="btn btn-primary">
                    <Download size={14} />
                    Download Excel (.xlsx)
                  </a>
                </div>
              </div>

              <div className="app-tabs">
                {(['students', 'registrations', 'payments', 'batches', 'attendance'] as const).map((ds) => (
                  <button
                    key={ds}
                    type="button"
                    className={`app-tab ${reportDataset === ds ? 'active' : ''}`}
                    onClick={() => {
                      setReportDataset(ds);
                      void loadReportPreview(ds);
                    }}
                  >
                    {formatStatusLabel(ds)}
                  </button>
                ))}
              </div>

              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {formatStatusLabel(reportDataset)} preview ({reportPreview.length} rows)
                  </h2>
                </div>
                <div className="table-wrap">
                  {reportPreview.length > 0 ? (
                    <table className="app-table">
                      <thead>
                        <tr>
                          {Object.keys(reportPreview[0])
                            .slice(0, 7)
                            .map((col) => (
                              <th key={col}>{col.replace(/_/g, ' ')}</th>
                            ))}
                        </tr>
                      </thead>
                      <tbody>
                        {reportPreview.slice(0, 20).map((row, idx) => (
                          <tr key={idx}>
                            {Object.keys(reportPreview[0])
                              .slice(0, 7)
                              .map((col) => (
                                <td key={col} className="tabular">
                                  {row[col] === null || row[col] === '' ? '—' : String(row[col])}
                                </td>
                              ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p style={{ margin: 0, color: 'var(--app-muted)' }}>No rows in this dataset.</p>
                  )}
                </div>
              </section>
            </>
          )}

          {/* ==============================================================
              TAB 9: WEBSITE CMS & CLUB SETTINGS
              ============================================================== */}
          {tab === 'cms' && isAdmin && cmsData && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Website CMS &amp; club settings</h1>
                  <p className="app-finding">
                    Edits here update the public website, QR Ph payment instructions, policies, achievements, and news immediately.
                  </p>
                </div>
              </div>

              <div style={{ display: 'grid', gap: 18 }}>
                <form className="panel" onSubmit={handleSaveSettings} style={{ display: 'grid', gap: 14 }}>
                  <h2 className="panel-title">Club profile, QR Ph instructions &amp; policies</h2>
                  <div className="form-grid-3">
                    <div className="field">
                      <label>Club name</label>
                      <input
                        className="input"
                        value={cmsData.settings.club_name}
                        onChange={(e) =>
                          setCmsData({ ...cmsData, settings: { ...cmsData.settings, club_name: e.target.value } })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>QR Ph merchant account / email</label>
                      <input
                        className="input"
                        value={cmsData.settings.interac_email}
                        onChange={(e) =>
                          setCmsData({ ...cmsData, settings: { ...cmsData.settings, interac_email: e.target.value } })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>Temporary hold duration (minutes)</label>
                      <input
                        type="number"
                        min={5}
                        max={120}
                        className="input"
                        value={cmsData.settings.hold_minutes}
                        onChange={(e) =>
                          setCmsData({
                            ...cmsData,
                            settings: { ...cmsData.settings, hold_minutes: Number(e.target.value) },
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label>QR Ph payment instructions</label>
                    <textarea
                      className="textarea"
                      value={cmsData.settings.interac_instructions}
                      onChange={(e) =>
                        setCmsData({
                          ...cmsData,
                          settings: { ...cmsData.settings, interac_instructions: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="form-grid-2">
                    <div className="field">
                      <label>Payment policy (v{cmsData.settings.policy_version})</label>
                      <textarea
                        className="textarea"
                        value={cmsData.settings.payment_policy}
                        onChange={(e) =>
                          setCmsData({ ...cmsData, settings: { ...cmsData.settings, payment_policy: e.target.value } })
                        }
                      />
                    </div>
                    <div className="field">
                      <label>Cancellation &amp; refund policy</label>
                      <textarea
                        className="textarea"
                        value={cmsData.settings.refund_policy}
                        onChange={(e) =>
                          setCmsData({ ...cmsData, settings: { ...cmsData.settings, refund_policy: e.target.value } })
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <button type="submit" className="btn btn-primary">
                      Save settings &amp; policies
                    </button>
                  </div>
                </form>

                <div className="form-grid-2">
                  <form className="panel" onSubmit={handleAddNews} style={{ display: 'grid', gap: 10 }}>
                    <h2 className="panel-title">Publish news &amp; announcement</h2>
                    <div className="field">
                      <label>Headline</label>
                      <input
                        className="input"
                        required
                        value={newsForm.title}
                        onChange={(e) => setNewsForm({ ...newsForm, title: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label>Summary</label>
                      <textarea
                        className="textarea"
                        required
                        value={newsForm.summary}
                        onChange={(e) => setNewsForm({ ...newsForm, summary: e.target.value })}
                      />
                    </div>
                    <button type="submit" className="btn btn-primary">
                      Publish announcement
                    </button>
                  </form>

                  <form className="panel" onSubmit={handleAddAchievement} style={{ display: 'grid', gap: 10 }}>
                    <h2 className="panel-title">Add club achievement</h2>
                    <div className="form-grid-2">
                      <div className="field">
                        <label>Title</label>
                        <input
                          className="input"
                          required
                          placeholder="U15 Boys Singles Gold"
                          value={achForm.title}
                          onChange={(e) => setAchForm({ ...achForm, title: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Athlete / Team</label>
                        <input
                          className="input"
                          required
                          value={achForm.athlete_or_team}
                          onChange={(e) => setAchForm({ ...achForm, athlete_or_team: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Event</label>
                        <input
                          className="input"
                          required
                          value={achForm.event_name}
                          onChange={(e) => setAchForm({ ...achForm, event_name: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Result</label>
                        <input
                          className="input"
                          value={achForm.result}
                          onChange={(e) => setAchForm({ ...achForm, result: e.target.value })}
                        />
                      </div>
                    </div>
                    <button type="submit" className="btn btn-primary">
                      Add achievement
                    </button>
                  </form>
                </div>

                <section className="panel">
                  <h2 className="panel-title" style={{ marginBottom: 12 }}>
                    Contact desk inquiries ({cmsData.inquiries.length})
                  </h2>
                  <div className="table-wrap">
                    <table className="app-table">
                      <thead>
                        <tr>
                          <th>From</th>
                          <th>Topic</th>
                          <th>Message</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cmsData.inquiries.map((inq) => (
                          <tr key={String(inq.id)}>
                            <td>
                              <div style={{ fontWeight: 500 }}>{String(inq.full_name)}</div>
                              <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{String(inq.email)}</div>
                            </td>
                            <td>{String(inq.topic)}</td>
                            <td style={{ fontSize: 13 }}>{String(inq.message)}</td>
                            <td>
                              <span className={statusPillClass(String(inq.status))}>{formatStatusLabel(String(inq.status))}</span>
                            </td>
                          </tr>
                        ))}
                        {cmsData.inquiries.length === 0 && (
                          <tr>
                            <td colSpan={4} style={{ color: 'var(--app-muted)' }}>
                              No website contact inquiries yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          )}

          {/* ==============================================================
              TAB 10: SECURITY, POLICY ACCEPTANCE AUDIT & DATABASE BACKUPS
              ============================================================== */}
          {tab === 'security' && isAdmin && secData && (
            <>
              <div className="app-title-row">
                <div>
                  <h1 className="app-h1">Security, privacy &amp; backups</h1>
                  <p className="app-finding">
                    Policy acceptance audit records, scrypt-secured role access, and on-demand SQLite database snapshots.
                  </p>
                </div>
                <div className="app-actions">
                  <button type="button" className="btn btn-primary" onClick={handleCreateBackup}>
                    Create SQLite backup snapshot
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gap: 18 }}>
                <section className="panel">
                  <h2 className="panel-title" style={{ marginBottom: 12 }}>
                    Database backup snapshots ({secData.backups.length})
                  </h2>
                  <div className="table-wrap">
                    <table className="app-table">
                      <thead>
                        <tr>
                          <th>Filename</th>
                          <th>Created ({tzAbbr})</th>
                          <th className="num">Size</th>
                          <th>Download</th>
                        </tr>
                      </thead>
                      <tbody>
                        {secData.backups.map((b) => (
                          <tr key={String(b.id)}>
                            <td className="tabular" style={{ fontWeight: 500 }}>
                              {String(b.filename)}
                            </td>
                            <td className="tabular">{formatMoncton(String(b.created_at))}</td>
                            <td className="num">{Math.round(Number(b.size_bytes) / 1024)} KB</td>
                            <td>
                              <a href={`/api/admin/backups/${String(b.filename)}`} className="btn btn-sm">
                                Download .db
                              </a>
                            </td>
                          </tr>
                        ))}
                        {secData.backups.length === 0 && (
                          <tr>
                            <td colSpan={4} style={{ color: 'var(--app-muted)' }}>
                              No manual backups taken yet. Click &ldquo;Create SQLite backup snapshot&rdquo; above.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="panel">
                  <h2 className="panel-title" style={{ marginBottom: 12 }}>
                    Policy acceptance audit trail ({secData.policyAcceptances.length})
                  </h2>
                  <div className="table-wrap">
                    <table className="app-table">
                      <thead>
                        <tr>
                          <th>Accepted ({tzAbbr})</th>
                          <th>Account</th>
                          <th>Registration</th>
                          <th>Policy version</th>
                          <th>IP address</th>
                        </tr>
                      </thead>
                      <tbody>
                        {secData.policyAcceptances.map((pa) => (
                          <tr key={String(pa.id)}>
                            <td className="tabular">{formatMoncton(String(pa.accepted_at))}</td>
                            <td>
                              <div style={{ fontWeight: 500 }}>{String(pa.user_name)}</div>
                              <div style={{ fontSize: 12, color: 'var(--app-muted)' }}>{String(pa.user_email)}</div>
                            </td>
                            <td className="tabular">{String(pa.reference_code || 'Account signup')}</td>
                            <td>v{String(pa.policy_version)}</td>
                            <td className="tabular">{String(pa.ip_address)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      </main>

      {/* MODAL: REVIEW QR PH RECEIPT */}
      {previewPay && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Verify QR Ph receipt">
          <div className="modal-card" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="panel-title" style={{ fontSize: 18 }}>
                QR Ph receipt verification · {String(previewPay.reference_code)}
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => setPreviewPay(null)}>
                Close
              </button>
            </div>
            <div style={{ fontSize: 14 }}>
              <strong>{String(previewPay.student_name)}</strong> ({String(previewPay.parent_name)}) ·{' '}
              <strong className="tabular">{formatPhp(Number(previewPay.amount_cad))}</strong> · QR Ph Ref:{' '}
              <strong className="tabular">{String(previewPay.interac_reference)}</strong>
            </div>

            {previewPay.receipt_filename ? (
              <div style={{ border: '1px solid var(--app-border)', borderRadius: 8, overflow: 'hidden', background: '#f8f7f3' }}>
                {String(previewPay.receipt_filename).endsWith('.pdf') ? (
                  <div style={{ padding: 20 }}>
                    <a
                      href={`/uploads/${String(previewPay.receipt_filename)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn"
                    >
                      Open uploaded PDF receipt
                    </a>
                  </div>
                ) : (
                  <img
                    src={`/uploads/${String(previewPay.receipt_filename)}`}
                    alt="Uploaded QR Ph payment receipt"
                    style={{ width: '100%', maxHeight: 360, objectFit: 'contain' }}
                  />
                )}
              </div>
            ) : null}

            <div className="field">
              <label>Rejection note (required only if rejecting)</label>
              <input
                className="input"
                placeholder="e.g. Transfer amount did not match installment total"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => handleVerifyPayment(Number(previewPay.id), 'reject')}
              >
                Reject &amp; request re-upload
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleVerifyPayment(Number(previewPay.id), 'verify')}
              >
                Approve &amp; confirm enrollment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: BOOKING REVIEW */}
      {selectedBooking && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Review booking">
          <div className="modal-card" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="panel-title" style={{ fontSize: 18 }}>
                Booking review · {String(selectedBooking.session_date)}
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedBooking(null)}>
                Close
              </button>
            </div>
            <div style={{ fontSize: 14, display: 'grid', gap: 6 }}>
              <div>
                <strong>Coach:</strong> {String(selectedBooking.coach_name)}
              </div>
              <div>
                <strong>Time ({tzAbbr}):</strong> {String(selectedBooking.start_time)}–{String(selectedBooking.end_time)} ·{' '}
                {String(selectedBooking.court_name)}
              </div>
              <div>
                <strong>Student / Batch:</strong> {String(selectedBooking.student_name || selectedBooking.batch_name || 'Group')}
              </div>
              <div>
                <strong>Status:</strong>{' '}
                <span className={statusPillClass(String(selectedBooking.status))}>
                  {formatStatusLabel(String(selectedBooking.status))}
                </span>
              </div>
              {selectedBooking.notes ? (
                <div>
                  <strong>Notes:</strong> {String(selectedBooking.notes)}
                </div>
              ) : null}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => handleUpdateBookingStatus(Number(selectedBooking.id), 'cancelled')}
              >
                Cancel booking
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => handleUpdateBookingStatus(Number(selectedBooking.id), 'completed')}
              >
                Mark completed
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleUpdateBookingStatus(Number(selectedBooking.id), 'confirmed')}
              >
                Confirm booking
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
