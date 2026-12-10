import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatPhp, type PublicOverview } from '../lib/api';

interface CoachSlot {
  start: string;
  end: string;
  available: boolean;
  state: 'open' | 'booked' | 'held' | 'blocked';
  note: string;
}

export function HomePage() {
  const navigate = useNavigate();
  const [data, setData] = useState<PublicOverview | null>(null);
  const [selectedCoachId, setSelectedCoachId] = useState<number>(1);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [slots, setSlots] = useState<CoachSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);

  useEffect(() => {
    api<PublicOverview>('/api/public/overview')
      .then((res) => {
        setData(res);
        setSelectedDate(res.todayYmd);
        if (res.coaches.length > 0) {
          setSelectedCoachId(res.coaches[0].id);
        }
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (!selectedCoachId || !selectedDate) return;
    setSlotsLoading(true);
    api<{ slots: CoachSlot[] }>(`/api/public/coach-slots?coachId=${selectedCoachId}&date=${selectedDate}`)
      .then((res) => setSlots(res.slots))
      .catch(() => setSlots([]))
      .finally(() => setSlotsLoading(false));
  }, [selectedCoachId, selectedDate]);

  // Progressive scroll-reveal observer for motion layer
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll('.reveal'));
    if (nodes.length === 0) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -32px 0px' }
    );
    for (const el of nodes) io.observe(el);
    return () => io.disconnect();
  }, [data]);

  const coaches = data?.coaches || [];
  const batches = data?.batches || [];
  const achievements = data?.achievements || [];
  const news = data?.news || [];
  const tzAbbr = data?.tzAbbr || 'PHT';

  return (
    <>
      {/* HERO — Sentence with inline court photograph strip */}
      <section className="pub-hero">
        <div className="pub-wrap">
          <h1 className="pub-hero-title">
            <span className="pub-hero-word">Play</span>
            <span className="pub-hero-strip">
              <img
                src="/images/court-hero.jpg"
                alt="Four matte-green indoor badminton courts at Manila Shuttle Club in Makati"
                width={1600}
                height={900}
              />
            </span>
            <span className="pub-hero-word">Manila</span>
          </h1>

          <div className="pub-hero-foot">
            <p className="pub-hero-copy">
              Structured private and seasonal badminton coaching by BWF and PBAD-certified coaches on four tournament
              courts in Makati City, Metro Manila.
            </p>
            <div className="pub-hero-cta">
              <Link to="/programs" className="pub-link-plain">
                View schedule &amp; fees
              </Link>
              <Link to="/register" className="pub-btn">
                Register &amp; book court
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* LIVE THING — Interactive Moncton Coach Slot Finder (America/Moncton) */}
      <section className="pub-live-band" aria-labelledby="live-slots-heading">
        <div className="pub-wrap pub-live-grid">
          <div className="pub-live-intro reveal">
            <h2 id="live-slots-heading" className="pub-section-h2">
              Live coach calendars
            </h2>
            <p className="pub-live-desc">
              Every slot reflects real-time bookings, group batches, and blocked court windows in Philippine local
              time ({tzAbbr}). Select an open hour to hold your spot.
            </p>
          </div>

          <div className="pub-live-widget reveal">
            <div className="pub-live-controls">
              <div>
                <label htmlFor="live-coach-select" className="pub-field-label">
                  Choose coach
                </label>
                <select
                  id="live-coach-select"
                  className="pub-select"
                  value={selectedCoachId}
                  onChange={(e) => setSelectedCoachId(Number(e.target.value))}
                >
                  {coaches.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} — {formatPhp(c.hourly_rate_cad)}/hr
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="live-date-input" className="pub-field-label">
                  Date ({tzAbbr})
                </label>
                <input
                  id="live-date-input"
                  type="date"
                  className="pub-input"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
              </div>
            </div>

            {slotsLoading ? (
              <p className="pub-slot-meta">Checking coach calendar…</p>
            ) : (
              <div className="pub-slots-grid">
                {slots.map((slot) => (
                  <button
                    key={slot.start}
                    type="button"
                    className="pub-slot-btn"
                    disabled={!slot.available}
                    onClick={() =>
                      navigate(
                        `/register?mode=individual&coachId=${selectedCoachId}&date=${selectedDate}&start=${slot.start}&end=${slot.end}`
                      )
                    }
                  >
                    <span className="pub-slot-time">
                      {slot.start}–{slot.end}
                    </span>
                    <span className="pub-slot-meta">
                      {slot.available ? `Open · Book ${tzAbbr}` : slot.note}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ABOUT — Portrait as Drop Cap */}
      <section className="pub-section" aria-labelledby="about-heading">
        <div className="pub-wrap pub-about-grid">
          <div className="pub-about-facts reveal">
            <h2 id="about-heading">Built for Manila</h2>
            <div className="pub-fact-item">
              <strong>Location</strong>
              485 Chino Roces Ave., Makati City, Metro Manila
            </div>
            <div className="pub-fact-item">
              <strong>Courts &amp; Ratios</strong>
              Four matte-green BWF-spec courts, capped at eight athletes per seasonal batch
            </div>
            <div className="pub-fact-item">
              <strong>Direct Booking</strong>
              Book private or group slots online, scan QR Ph, and track completed session balances
            </div>
          </div>

          <div className="pub-about-prose reveal">
            <img
              src="/images/coaching-session.jpg"
              alt="Coach demonstrating overhead clear grip and footwork to a junior player"
              className="pub-dropcap-img"
              width={600}
              height={600}
              loading="lazy"
            />
            <p className="pub-statement">
              Manila Shuttle Club pairs BWF and PBAD-certified Philippine coaches with small-group training batches and
              dedicated one-on-one court hours.
            </p>
            <p className="pub-statement pub-statement-muted">
              Players book directly online without creating portals, lock seats with an automatic fifteen-minute
              hold while paying via QR Ph, and receive automated confirmation and session balance updates.
            </p>
          </div>
        </div>
      </section>

      {/* SCHEDULE & PRICING — Statement, table pushed right + 4:5 photo */}
      <section className="pub-section" style={{ paddingTop: 0 }} aria-labelledby="schedule-heading">
        <div className="pub-wrap">
          <h2 id="schedule-heading" className="pub-section-h2 pub-list-head reveal">
            Seasonal batches &amp; capacity
          </h2>

          <div className="pub-list-layout">
            <div className="pub-list-photo-col reveal">
              <img
                src="/images/competitive-rally.jpg"
                alt="Competitive badminton players mid-rally across the net"
                className="pub-list-photo"
                width={800}
                height={1000}
                loading="lazy"
              />
              <p className="pub-list-caption">
                Term and Summer cohorts enforce hard court limits with automatic waitlist queuing.
              </p>
            </div>

            <div className="pub-list-table-col reveal">
              {batches.map((b, idx) => (
                <Link
                  key={b.id}
                  to={`/register?programId=${b.program_id}&batchId=${b.id}`}
                  className={`pub-schedule-row ${idx > 0 && idx % 3 === 0 ? 'pub-schedule-group-gap' : ''}`}
                >
                  <span className="pub-row-kind">{b.season_name}</span>
                  <span className="pub-row-title">
                    {b.name}
                    <span className="pub-row-sub">
                      {b.day_of_week} · {b.start_time}–{b.end_time} {tzAbbr} · {b.lead_coach_name}
                    </span>
                  </span>
                  <span className="pub-row-right">
                    {formatPhp(b.fee_cad)}
                    <span className={`pub-row-seats ${b.capacity.is_full ? 'full' : ''}`}>
                      {b.capacity.is_full
                        ? `Waitlist (${b.capacity.waitlist_count} waiting)`
                        : `${b.capacity.available_spots} of ${b.capacity.max_capacity} open`}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* PRICING FIELD — Full-bleed flat court green block */}
      <section className="pub-green-field" aria-labelledby="offer-heading">
        <div className="pub-wrap">
          <h2 id="offer-heading" className="pub-offer-headline reveal">
            Five private hours, <span className="pub-price-block">₱6,800</span>
          </h2>

          <div className="pub-offer-foot">
            <p className="pub-offer-desc reveal">
              Pick your coach, reserve court times in Philippine Time (PHT) with built-in conflict prevention, and pay
              in PHP via QR Ph (GCash, Maya, or any Philippine bank). Every completed session updates your package balance automatically.
            </p>
            <div className="pub-offer-action reveal">
              <Link to="/register?mode=individual" className="pub-btn pub-btn-invert">
                Book private package
              </Link>
              <Link to="/programs" className="pub-offer-secondary">
                Compare seasonal &amp; installment plans
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* OUR COACHES — Asymmetric feature photo + roster */}
      <section className="pub-section" aria-labelledby="coaches-heading">
        <div className="pub-wrap">
          <h2 id="coaches-heading" className="pub-section-h2 reveal">
            Our coaches
          </h2>

          <div className="pub-coaches-grid">
            <div className="pub-coach-feature reveal">
              <div className="pub-coach-feature-img-wrap">
                <img
                  src="/images/shuttle-detail.jpg"
                  alt="Goose-feather shuttlecocks and carbon rackets beside the green court line"
                  className="pub-coach-feature-img"
                  width={1200}
                  height={900}
                  loading="lazy"
                />
              </div>
              <p className="pub-list-caption">
                Three BWF and PBAD-certified coaches leading private singles, competitive doubles, and youth foundations.
              </p>
            </div>

            <div className="pub-coach-list">
              {coaches.map((coach) => (
                <article key={coach.id} className="pub-coach-item reveal">
                  <div className="pub-coach-top">
                    <h3 className="pub-coach-name">{coach.full_name}</h3>
                    <span className="pub-coach-rate">{formatPhp(coach.hourly_rate_cad)}/hr</span>
                  </div>
                  <p className="pub-coach-role">
                    {coach.title} · {coach.nccp_level}
                  </p>
                  <p className="pub-coach-bio">{coach.bio}</p>
                  <Link to={`/register?mode=individual&coachId=${coach.id}`} className="pub-coach-link">
                    Book with {coach.full_name.split(' ')[0]}
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ACHIEVEMENTS & NEWS */}
      <section className="pub-proof-section" aria-labelledby="news-heading">
        <div className="pub-wrap">
          <h2 id="news-heading" className="pub-section-h2 reveal">
            Achievements &amp; club news
          </h2>

          <div className="pub-proof-grid">
            <div className="pub-achievements-col">
              {achievements.slice(0, 3).map((a) => (
                <article key={a.id} className="pub-editorial-item reveal">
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

            <div className="pub-news-col">
              {news.slice(0, 3).map((n) => (
                <article key={n.id} className="pub-editorial-item reveal">
                  <div className="pub-editorial-meta">
                    {n.published_date} · {n.category}
                  </div>
                  <h3 className="pub-editorial-title">{n.title}</h3>
                  <p className="pub-editorial-body">{n.summary}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CONTACT BAND — Sentence, square photo, two links */}
      <section className="pub-contact-band" aria-labelledby="contact-close-heading">
        <div className="pub-wrap pub-contact-grid">
          <div className="pub-contact-lead reveal">
            <h2 id="contact-close-heading" className="pub-section-h2">
              Questions before registering
            </h2>
            <p>
              Unsure which batch fits your child, or need installment dates arranged? Reach our Makati coaching desk
              directly.
            </p>
          </div>

          <div className="pub-contact-photo-wrap reveal">
            <img
              src="/images/court-hero.jpg"
              alt="Manila Shuttle Club indoor courts in Makati City"
              className="pub-contact-photo"
              width={400}
              height={400}
              loading="lazy"
            />
          </div>

          <div className="pub-contact-links reveal">
            <h3>Start here</h3>
            <Link to="/register">Online registration &amp; seat hold</Link>
            <Link to="/contact">Message our Makati desk</Link>
            <Link to="/policies">Payment, cancellation &amp; refund policy</Link>
            <p className="pub-contact-note">Replies within one business day · Asia/Manila (PHT)</p>
          </div>
        </div>
      </section>
    </>
  );
}
