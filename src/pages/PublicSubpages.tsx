import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatPhp, type PublicOverview } from '../lib/api';

function useOverview() {
  const [data, setData] = useState<PublicOverview | null>(null);
  useEffect(() => {
    api<PublicOverview>('/api/public/overview').then(setData).catch(console.error);
  }, []);
  return data;
}

export function AboutPage() {
  const data = useOverview();
  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">About Manila Shuttle Club</h1>
        <p className="pub-page-sub">
          Four dedicated tournament courts on Chino Roces Avenue in Makati City, Metro Manila, built around structured
          BWF/PBAD coaching, transparent family scheduling, and national competition pathways.
        </p>
      </div>

      <div className="pub-content-band">
        <div className="pub-two-col" style={{ marginBottom: 56 }}>
          <div style={{ gridColumn: '1 / span 6' }}>
            <img
              src="/images/coaching-session.jpg"
              alt="Coaching session on Court 1"
              style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover' }}
            />
          </div>
          <div className="pub-panel" style={{ gridColumn: '7 / span 6' }}>
            <h2 className="pub-section-h2" style={{ fontSize: 36, marginBottom: 16 }}>
              How the club runs
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: 17 }}>
              Every group batch is capped by court space so junior and adult players spend their hour hitting shuttles,
              not waiting on the sidelines. Coaches manage individual calendars in Philippine Time (PHT) with automatic
              conflict checks.
            </p>
            <p style={{ margin: '0 0 22px', fontSize: 17, color: 'var(--muted)' }}>
              Tuition is collected in Philippine Pesos (PHP) via QR Ph (GCash, Maya, BPI, BDO, UnionBank, and other Philippine banks) with mandatory receipt uploads and
              manual verification by our club administrator.
            </p>
            <Link to="/register" className="pub-btn">
              Register a player
            </Link>
          </div>
        </div>

        <h2 className="pub-section-h2" style={{ marginBottom: 24 }}>
          Club achievements
        </h2>
        <div className="pub-proof-grid" style={{ marginTop: 0, marginBottom: 56 }}>
          {(data?.achievements || []).map((a, i) => (
            <article
              key={a.id}
              className="pub-panel"
              style={{ gridColumn: i % 2 === 0 ? '1 / span 6' : '7 / span 6' }}
            >
              <div className="pub-editorial-meta">
                {a.year} · {a.event_name} · {a.result}
              </div>
              <h3 className="pub-editorial-title">
                {a.title} — {a.athlete_or_team}
              </h3>
              <p className="pub-editorial-body">{a.summary}</p>
            </article>
          ))}
        </div>

        <h2 className="pub-section-h2" style={{ marginBottom: 24 }}>
          News &amp; announcements
        </h2>
        <div style={{ display: 'grid', gap: 18 }}>
          {(data?.news || []).map((post) => (
            <article key={post.id} className="pub-panel">
              <div className="pub-editorial-meta">
                {post.published_date} · {post.category}
              </div>
              <h3 className="pub-editorial-title">{post.title}</h3>
              <p style={{ margin: '0 0 8px', fontSize: 16 }}>{post.summary}</p>
              <p className="pub-editorial-body">{post.body}</p>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CoachesPage() {
  const data = useOverview();
  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">Our coaching staff</h1>
        <p className="pub-page-sub">
          Certified Philippine badminton coaches available for private one-on-one court hours and seasonal squad
          instruction in Makati City.
        </p>
      </div>

      <div className="pub-content-band" style={{ display: 'grid', gap: 28 }}>
        {(data?.coaches || []).map((coach) => (
          <article key={coach.id} className="pub-panel pub-two-col">
            <div style={{ gridColumn: '1 / span 4' }}>
              <img
                src={coach.image_url || '/images/coaching-session.jpg'}
                alt={coach.full_name}
                style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover' }}
              />
            </div>
            <div style={{ gridColumn: '5 / span 8' }}>
              <div className="pub-coach-top">
                <h2 className="pub-coach-name" style={{ fontSize: 38 }}>
                  {coach.full_name}
                </h2>
                <span className="pub-coach-rate" style={{ fontSize: 20 }}>
                  {formatPhp(coach.hourly_rate_cad)} / hour
                </span>
              </div>
              <p className="pub-coach-role" style={{ fontSize: 16 }}>
                {coach.title} · {coach.nccp_level}
              </p>
              <p style={{ margin: '0 0 12px', fontSize: 17 }}>{coach.bio}</p>
              <p style={{ margin: '0 0 22px', fontSize: 15, color: 'var(--muted)' }}>
                <strong>Specialties:</strong> {coach.specialties}
              </p>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                <Link to={`/register?mode=individual&coachId=${coach.id}`} className="pub-btn">
                  Book 1-on-1 with {coach.full_name.split(' ')[0]}
                </Link>
                <span style={{ fontSize: 14, color: 'var(--muted)' }}>
                  {coach.email} · {coach.phone}
                </span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

export function ProgramsPage() {
  const data = useOverview();
  const [filter, setFilter] = useState<string>('all');
  const programs = (data?.programs || []).filter((p) => filter === 'all' || p.category === filter);
  const batches = data?.batches || [];
  const tzAbbr = data?.tzAbbr || 'PHT';

  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">Training programs &amp; fees</h1>
        <p className="pub-page-sub">
          Individual packages, Seasonal youth groups, Competitive tournament squads, and Summer intensive camps in
          Philippine Time ({tzAbbr}).
        </p>
      </div>

      <div className="pub-content-band">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 28 }}>
          {['all', 'individual', 'seasonal', 'competitive', 'summer'].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`pub-btn ${filter === cat ? '' : 'pub-btn-invert'}`}
              style={{ padding: '10px 18px' }}
            >
              {cat === 'all' ? 'All programs' : cat.charAt(0).toUpperCase() + cat.slice(1)}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gap: 24, marginBottom: 56 }}>
          {programs.map((prog) => {
            const progBatches = batches.filter((b) => b.program_id === prog.id);
            return (
              <article key={prog.id} className="pub-panel">
                <div className="pub-coach-top" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
                  <h2 className="pub-coach-name" style={{ fontSize: 34 }}>
                    {prog.name}
                  </h2>
                  <span className="pub-coach-rate" style={{ fontSize: 22 }}>
                    {formatPhp(prog.fee_cad)} PHP
                  </span>
                </div>
                <p style={{ margin: '0 0 8px', fontSize: 17 }}>{prog.description}</p>
                <p style={{ margin: '0 0 18px', fontSize: 15, color: 'var(--muted)' }}>
                  Skill range: {prog.skill_range} · Includes {prog.sessions_included} sessions ·{' '}
                  {prog.allow_installments
                    ? `Eligible for ${prog.installment_count} scheduled QR Ph installments`
                    : 'Single QR Ph payment'}
                </p>

                {prog.category === 'individual' ? (
                  <Link to={`/register?mode=individual&programId=${prog.id}`} className="pub-btn">
                    Select coach &amp; time slot
                  </Link>
                ) : (
                  <div style={{ display: 'grid', gap: 10 }}>
                    {progBatches.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          background: 'var(--bg)',
                          padding: '16px 20px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 16,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <strong style={{ fontSize: 16 }}>{b.name}</strong>
                          <div style={{ fontSize: 14, color: 'var(--muted)' }}>
                            {b.season_name} · {b.day_of_week} {b.start_time}–{b.end_time} {tzAbbr} · {b.court_name} ·
                            Lead: {b.lead_coach_name}
                            {b.assistant_coach_name ? ` / Asst: ${b.assistant_coach_name}` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                          <div style={{ textAlign: 'right' }}>
                            <div className="tabular" style={{ fontWeight: 600 }}>
                              {formatPhp(b.fee_cad)}
                            </div>
                            <div
                              style={{
                                fontSize: 13,
                                color: b.capacity.is_full ? 'var(--app-warning)' : 'var(--accent)',
                                fontWeight: 600,
                              }}
                            >
                              {b.capacity.is_full
                                ? `Full · ${b.capacity.waitlist_count} waitlisted`
                                : `${b.capacity.available_spots} / ${b.capacity.max_capacity} seats open`}
                            </div>
                          </div>
                          <Link
                            to={`/register?programId=${prog.id}&batchId=${b.id}`}
                            className={`pub-btn ${b.capacity.is_full ? 'pub-btn-dark' : ''}`}
                          >
                            {b.capacity.is_full ? 'Join waitlist' : 'Hold seat'}
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function PoliciesPage() {
  const data = useOverview();
  const s = data?.settings;
  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">Club policies</h1>
        <p className="pub-page-sub">
          Payment, Cancellation, Refund, and Privacy terms · Active Policy Version {s?.policy_version || '2026.1'} ·
          Philippine Time (Asia/Manila).
        </p>
      </div>

      <div className="pub-content-band" style={{ display: 'grid', gap: 24, maxWidth: 920 }}>
        <section className="pub-panel">
          <h2 className="pub-coach-name" style={{ fontSize: 30, marginBottom: 12 }}>
            QR Ph &amp; installment policy
          </h2>
          <p style={{ margin: '0 0 12px', fontSize: 16 }}>{s?.payment_policy}</p>
          <p style={{ margin: 0, fontSize: 15, color: 'var(--muted)' }}>
            <strong>QR Ph Instructions:</strong> {s?.interac_instructions}
          </p>
        </section>

        <section className="pub-panel">
          <h2 className="pub-coach-name" style={{ fontSize: 30, marginBottom: 12 }}>
            Cancellation &amp; rescheduling policy
          </h2>
          <p style={{ margin: 0, fontSize: 16 }}>{s?.cancellation_policy}</p>
        </section>

        <section className="pub-panel">
          <h2 className="pub-coach-name" style={{ fontSize: 30, marginBottom: 12 }}>
            Refund policy
          </h2>
          <p style={{ margin: 0, fontSize: 16 }}>{s?.refund_policy}</p>
        </section>

        <section className="pub-panel">
          <h2 className="pub-coach-name" style={{ fontSize: 30, marginBottom: 12 }}>
            Data protection &amp; privacy
          </h2>
          <p style={{ margin: 0, fontSize: 16 }}>{s?.privacy_policy}</p>
        </section>
      </div>
    </div>
  );
}

export function ContactPage() {
  const data = useOverview();
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', topic: 'Program Placement', message: '' });
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatus(null);
    try {
      await api('/api/public/contact', { method: 'POST', body: JSON.stringify(form) });
      setStatus({ type: 'ok', text: 'Inquiry received by our Makati coaching desk. We will reply within one business day.' });
      setForm({ full_name: '', email: '', phone: '', topic: 'Program Placement', message: '' });
    } catch (err) {
      setStatus({ type: 'err', text: (err as Error).message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">Contact our Makati desk</h1>
        <p className="pub-page-sub">
          Reach us regarding junior skill placement, private coach bookings, or QR Ph installments in PHP.
        </p>
      </div>

      <div className="pub-content-band pub-two-col">
        <div className="pub-panel" style={{ gridColumn: '1 / span 5' }}>
          <h2 className="pub-coach-name" style={{ fontSize: 32, marginBottom: 16 }}>
            Facility &amp; hours
          </h2>
          <p style={{ margin: '0 0 12px', fontSize: 16 }}>
            <strong>{data?.settings.club_name || 'Manila Shuttle Club'}</strong>
            <br />
            {data?.settings.address || '485 Chino Roces Avenue, Makati City'}
            <br />
            {data?.settings.city_province || 'Metro Manila 1231, Philippines'}
          </p>
          <p style={{ margin: '0 0 12px', fontSize: 16 }}>
            <strong>Phone:</strong> {data?.settings.phone || '+63 2 8555 0148'}
            <br />
            <strong>Email:</strong> {data?.settings.contact_email || 'desk@manilashuttle.ph'}
            <br />
            <strong>QR Ph Merchant:</strong> Manila Shuttle Club ({data?.settings.interac_email || 'payments@manilashuttle.ph'})
          </p>
          <p style={{ margin: 0, fontSize: 15, color: 'var(--muted)' }}>
            All schedules and deadlines operate in Philippine Time (Asia/Manila).
          </p>
        </div>

        <form className="pub-panel-white" style={{ gridColumn: '6 / span 7' }} onSubmit={handleSubmit}>
          <h2 className="pub-coach-name" style={{ fontSize: 32, marginBottom: 18 }}>
            Send a message
          </h2>
          {status && <div className={status.type === 'ok' ? 'pub-alert-ok' : 'pub-alert-err'}>{status.text}</div>}

          <div className="pub-form-grid">
            <div>
              <label htmlFor="c-name" className="pub-field-label">
                Full name
              </label>
              <input
                id="c-name"
                required
                className="pub-input"
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="c-email" className="pub-field-label">
                Email address
              </label>
              <input
                id="c-email"
                type="email"
                required
                className="pub-input"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="c-phone" className="pub-field-label">
                Phone number
              </label>
              <input
                id="c-phone"
                className="pub-input"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="c-topic" className="pub-field-label">
                Topic
              </label>
              <select
                id="c-topic"
                className="pub-select"
                value={form.topic}
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
              >
                <option>Program Placement</option>
                <option>Private Coaching</option>
                <option>QR Ph Payments &amp; Installments</option>
                <option>Waitlist &amp; Capacity</option>
                <option>General Inquiry</option>
              </select>
            </div>
            <div className="pub-form-full">
              <label htmlFor="c-msg" className="pub-field-label">
                Message
              </label>
              <textarea
                id="c-msg"
                rows={4}
                required
                className="pub-textarea"
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
              />
            </div>
          </div>

          <div style={{ marginTop: 20 }}>
            <button type="submit" className="pub-btn" disabled={submitting}>
              {submitting ? 'Sending…' : 'Send inquiry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
