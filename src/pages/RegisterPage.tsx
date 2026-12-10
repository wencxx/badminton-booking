import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, formatPhp, formatMoncton, type PublicOverview } from '../lib/api';
import { QrPhCard } from '../components/QrPhCard';
import { useAuth } from '../lib/authContext';

interface CoachSlot {
  start: string;
  end: string;
  available: boolean;
  state: string;
  note: string;
}

interface BookingResult {
  email: string;
  registration: {
    id: number;
    reference_code: string;
    status: string;
    total_fee_cad: number;
    payment_plan: string;
    hold_expires_at: string | null;
    waitlist_position: number | null;
    student_name?: string;
    program_name?: string;
  };
  payments: Array<{
    id: number;
    installment_number: number;
    total_installments: number;
    amount_cad: number;
    due_date: string;
    status: string;
    interac_reference?: string;
    rejection_reason?: string;
  }>;
}

export function RegisterPage() {
  const [params] = useSearchParams();
  const { tzAbbr } = useAuth();

  const [viewMode, setViewMode] = useState<'book' | 'lookup'>(
    params.get('view') === 'lookup' ? 'lookup' : 'book'
  );
  const [overview, setOverview] = useState<PublicOverview | null>(null);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  // Direct player details (no account login required!)
  const [playerForm, setPlayerForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    skill_level: 'Intermediate',
  });

  // Program / batch / coach slot selection
  const [selectedProgramId, setSelectedProgramId] = useState<number>(0);
  const [selectedBatchId, setSelectedBatchId] = useState<number>(0);
  const [selectedCoachId, setSelectedCoachId] = useState<number>(1);
  const [slotDate, setSlotDate] = useState<string>('');
  const [slots, setSlots] = useState<CoachSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<{ start: string; end: string } | null>(null);
  const [paymentPlan, setPaymentPlan] = useState<'full' | 'installment'>('full');
  const [acceptPolicy, setAcceptPolicy] = useState(false);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Lookup existing booking
  const [lookupRef, setLookupRef] = useState('');
  const [lookupEmail, setLookupEmail] = useState('');
  const [lookingUp, setLookingUp] = useState(false);

  // Step 2: QR Ph Payment & Mandatory Receipt Upload
  const [booking, setBooking] = useState<BookingResult | null>(null);
  const [activePayId, setActivePayId] = useState<number>(0);
  const [qrRef, setQrRef] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [receiptUploaded, setReceiptUploaded] = useState(false);

  useEffect(() => {
    api<PublicOverview>('/api/public/overview')
      .then((res) => {
        setOverview(res);
        setSlotDate(params.get('date') || res.todayYmd);

        const qMode = params.get('mode');
        const qProg = Number(params.get('programId') || 0);
        const qBatch = Number(params.get('batchId') || 0);
        const qCoach = Number(params.get('coachId') || 0);
        const qStart = params.get('start');
        const qEnd = params.get('end');

        if (qCoach) setSelectedCoachId(qCoach);
        else if (res.coaches[0]) setSelectedCoachId(res.coaches[0].id);

        if (qStart && qEnd) setSelectedSlot({ start: qStart, end: qEnd });

        if (qProg) {
          setSelectedProgramId(qProg);
        } else if (qMode === 'individual') {
          const ind = res.programs.find((p) => p.category === 'individual');
          if (ind) setSelectedProgramId(ind.id);
        } else if (res.programs[0]) {
          setSelectedProgramId(res.programs[0].id);
        }

        if (qBatch) {
          setSelectedBatchId(qBatch);
        }
      })
      .catch(console.error);
  }, [params]);

  const activeProgram = useMemo(
    () => overview?.programs.find((p) => p.id === selectedProgramId) || null,
    [overview, selectedProgramId]
  );

  const matchingBatches = useMemo(
    () => (overview?.batches || []).filter((b) => b.program_id === selectedProgramId),
    [overview, selectedProgramId]
  );

  useEffect(() => {
    if (activeProgram && activeProgram.category !== 'individual') {
      if (!matchingBatches.some((b) => b.id === selectedBatchId)) {
        setSelectedBatchId(matchingBatches[0]?.id || 0);
      }
      if (!activeProgram.allow_installments) {
        setPaymentPlan('full');
      }
    } else {
      setPaymentPlan('full');
    }
  }, [activeProgram, matchingBatches, selectedBatchId]);

  useEffect(() => {
    if (activeProgram?.category !== 'individual' || !selectedCoachId || !slotDate) return;
    api<{ slots: CoachSlot[] }>(`/api/public/coach-slots?coachId=${selectedCoachId}&date=${slotDate}`)
      .then((res) => setSlots(res.slots))
      .catch(() => setSlots([]));
  }, [activeProgram, selectedCoachId, slotDate]);

  const selectFirstUnpaid = (res: BookingResult) => {
    const unpaid = res.payments.find((p) => p.status !== 'verified' && p.status !== 'pending_verification');
    setActivePayId(unpaid?.id || res.payments[0]?.id || 0);
  };

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    if (!playerForm.full_name.trim() || !playerForm.email.trim()) {
      setError('Please enter the player name and email address.');
      return;
    }
    if (!acceptPolicy) {
      setError('Please accept the Payment, Cancellation, and Refund Policies to continue.');
      return;
    }
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        ...playerForm,
        program_id: selectedProgramId,
        payment_plan: paymentPlan,
        accept_policy: true,
        notes,
      };
      if (activeProgram?.category === 'individual') {
        payload.coach_id = selectedCoachId;
        if (selectedSlot) {
          payload.session_date = slotDate;
          payload.start_time = selectedSlot.start;
          payload.end_time = selectedSlot.end;
        }
      } else {
        payload.batch_id = selectedBatchId;
      }

      const res = await api<BookingResult>('/api/public/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setBooking(res);
      setReceiptUploaded(false);
      selectFirstUnpaid(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    setLookingUp(true);
    try {
      const res = await api<BookingResult>('/api/public/lookup', {
        method: 'POST',
        body: JSON.stringify({ reference_code: lookupRef.trim(), email: lookupEmail.trim() }),
      });
      setBooking(res);
      setReceiptUploaded(false);
      selectFirstUnpaid(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLookingUp(false);
    }
  };

  const handleReceiptUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking || !activePayId) return;
    if (!receiptFile) {
      setError('Please attach your QR Ph / InstaPay payment screenshot or PDF receipt.');
      return;
    }
    if (!qrRef.trim()) {
      setError('Please enter your QR Ph / InstaPay transaction reference number.');
      return;
    }
    setError('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('receipt', receiptFile);
      fd.append('interac_reference', qrRef.trim());
      fd.append('reference_code', booking.registration.reference_code);
      fd.append('email', booking.email);
      await api(`/api/public/payments/${activePayId}/receipt`, {
        method: 'POST',
        body: fd,
      });
      setReceiptUploaded(true);
      setOkMsg(
        `QR Ph receipt uploaded for ${booking.registration.reference_code}. Your seat hold is locked while our administrator verifies your payment.`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const activeBatch = matchingBatches.find((b) => b.id === selectedBatchId) || null;
  const totalFee =
    activeProgram?.category === 'individual'
      ? activeProgram.fee_cad
      : activeBatch?.fee_cad || activeProgram?.fee_cad || 0;
  const dueNow =
    paymentPlan === 'installment' && activeProgram?.allow_installments
      ? totalFee / Math.max(2, activeProgram.installment_count)
      : totalFee;

  const activePayment = booking?.payments.find((p) => p.id === activePayId) || booking?.payments[0] || null;

  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">Online registration &amp; booking</h1>
        <p className="pub-page-sub">
          Reserve a seasonal batch or private coaching slot in Philippine local time ({tzAbbr}). Seats are held
          temporarily for {overview?.settings.hold_minutes || 15} minutes while you scan QR Ph and upload your payment
          receipt.
        </p>
      </div>

      <div className="pub-content-band">
        {!booking && (
          <div style={{ display: 'flex', gap: 10, marginBottom: 24, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`pub-btn ${viewMode === 'book' ? '' : 'pub-btn-invert'}`}
              onClick={() => {
                setViewMode('book');
                setError('');
              }}
            >
              New registration &amp; booking
            </button>
            <button
              type="button"
              className={`pub-btn ${viewMode === 'lookup' ? '' : 'pub-btn-invert'}`}
              onClick={() => {
                setViewMode('lookup');
                setError('');
              }}
            >
              Check booking / upload receipt
            </button>
          </div>
        )}

        {error && <div className="pub-alert-err">{error}</div>}
        {okMsg && <div className="pub-alert-ok">{okMsg}</div>}

        {booking ? (
          <div className="pub-two-col">
            <div className="pub-panel-white" style={{ gridColumn: '1 / span 7' }}>
              <h2 className="pub-coach-name" style={{ fontSize: 36, marginBottom: 12 }}>
                {booking.registration.status === 'waitlisted'
                  ? `Waitlist position #${booking.registration.waitlist_position}`
                  : receiptUploaded || booking.registration.status === 'pending_verification'
                    ? 'Receipt submitted for verification'
                    : booking.registration.status === 'confirmed' && activePayment?.status === 'verified'
                      ? 'Booking confirmed'
                      : 'Seat held — scan QR Ph to pay'}
              </h2>

              <p style={{ fontSize: 17, margin: '0 0 16px' }}>
                Reference code: <strong className="tabular">{booking.registration.reference_code}</strong> · Status:{' '}
                <strong>
                  {receiptUploaded ? 'PENDING VERIFICATION' : booking.registration.status.replace(/_/g, ' ').toUpperCase()}
                </strong>
              </p>

              {booking.registration.status === 'waitlisted' ? (
                <div>
                  <p style={{ fontSize: 16 }}>
                    This batch is currently at maximum court capacity. No payment is required now. We will email{' '}
                    <strong>{booking.email}</strong> immediately if an unpaid hold expires or a seat opens.
                  </p>
                  <button
                    type="button"
                    className="pub-btn"
                    style={{ marginTop: 14 }}
                    onClick={() => setBooking(null)}
                  >
                    Back to programs
                  </button>
                </div>
              ) : receiptUploaded ? (
                <div>
                  <p style={{ fontSize: 16 }}>
                    Thank you. Our administrator will manually verify your QR Ph payment receipt and send confirmation to{' '}
                    <strong>{booking.email}</strong>. Keep your reference code{' '}
                    <strong className="tabular">{booking.registration.reference_code}</strong> to check status or upload
                    future installments anytime.
                  </p>
                  <div style={{ display: 'flex', gap: 14, marginTop: 18, flexWrap: 'wrap' }}>
                    <Link to="/programs" className="pub-btn">
                      Browse more programs
                    </Link>
                    <button
                      type="button"
                      className="pub-btn pub-btn-dark"
                      onClick={() => {
                        setBooking(null);
                        setReceiptUploaded(false);
                        setQrRef('');
                        setReceiptFile(null);
                      }}
                    >
                      Book another session
                    </button>
                  </div>
                </div>
              ) : activePayment && activePayment.status !== 'verified' ? (
                <>
                  <div
                    className="pub-panel"
                    style={{
                      marginBottom: 22,
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                      gap: 20,
                      alignItems: 'start',
                    }}
                  >
                    <QrPhCard
                      merchantName={(overview?.settings.club_name || 'MANILA SHUTTLE CLUB').toUpperCase()}
                      merchantAccount={overview?.settings.interac_email || 'payments@manilashuttle.ph'}
                      referenceCode={booking.registration.reference_code}
                      amountPhp={activePayment.amount_cad}
                    />
                    <div>
                      {booking.registration.hold_expires_at && (
                        <p style={{ margin: '0 0 10px', fontWeight: 600 }}>
                          Hold expires: {formatMoncton(booking.registration.hold_expires_at)}
                        </p>
                      )}
                      <p style={{ margin: '0 0 8px' }}>
                        <strong>Payment Method:</strong> QR Ph / InstaPay (GCash, Maya, BPI, BDO, UnionBank, Metrobank)
                      </p>
                      <p style={{ margin: '0 0 8px' }}>
                        <strong>Merchant Account:</strong>{' '}
                        {overview?.settings.club_name || 'Manila Shuttle Club'} (
                        {overview?.settings.interac_email || 'payments@manilashuttle.ph'})
                      </p>
                      <p style={{ margin: '0 0 10px' }}>
                        <strong>Amount due now:</strong>{' '}
                        <span className="tabular">{formatPhp(activePayment.amount_cad)}</span>
                        {booking.payments.length > 1
                          ? ` (Installment ${activePayment.installment_number} of ${activePayment.total_installments})`
                          : ' (Full payment)'}
                      </p>
                      <p style={{ margin: 0, fontSize: 14, color: 'var(--muted)' }}>
                        {overview?.settings.interac_instructions}
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleReceiptUpload} style={{ display: 'grid', gap: 16 }}>
                    <div>
                      <label className="pub-field-label" htmlFor="qr-ref">
                        QR Ph / InstaPay reference number (from GCash, Maya, or bank receipt)
                      </label>
                      <input
                        id="qr-ref"
                        required
                        className="pub-input"
                        placeholder="e.g. QRPH-904812755"
                        value={qrRef}
                        onChange={(e) => setQrRef(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="pub-field-label" htmlFor="receipt-upload">
                        Mandatory receipt upload (PNG, JPG, WEBP, or PDF · max 5 MB)
                      </label>
                      <input
                        id="receipt-upload"
                        type="file"
                        required
                        accept=".png,.jpg,.jpeg,.webp,.pdf,.svg"
                        className="pub-input"
                        onChange={(e) => setReceiptFile(e.target.files?.[0] || null)}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                      <button type="submit" className="pub-btn" disabled={uploading}>
                        {uploading ? 'Uploading receipt…' : 'Submit QR Ph receipt'}
                      </button>
                      <button
                        type="button"
                        className="pub-btn pub-btn-dark"
                        onClick={() => {
                          setBooking(null);
                          setViewMode('lookup');
                          setLookupRef(booking.registration.reference_code);
                          setLookupEmail(booking.email);
                        }}
                      >
                        Done for now
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <div>
                  <p style={{ fontSize: 16 }}>
                    All scheduled payments for this registration are verified. See you on court in Makati!
                  </p>
                  <button
                    type="button"
                    className="pub-btn"
                    style={{ marginTop: 14 }}
                    onClick={() => setBooking(null)}
                  >
                    Book another session
                  </button>
                </div>
              )}
            </div>

            <aside className="pub-panel" style={{ gridColumn: '8 / span 5' }}>
              <h3 className="pub-coach-name" style={{ fontSize: 28, marginBottom: 12 }}>
                Payment schedule
              </h3>
              {booking.payments.length === 0 ? (
                <p style={{ margin: 0 }}>Waitlisted — payment schedule generated upon promotion.</p>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {booking.payments.map((p) => (
                    <div key={p.id} style={{ background: 'var(--bg)', padding: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong>
                          Installment {p.installment_number} of {p.total_installments}
                        </strong>
                        <span style={{ fontSize: 13, fontWeight: 600, color: p.status === 'verified' ? 'var(--accent)' : 'var(--muted)' }}>
                          {p.status.replace(/_/g, ' ').toUpperCase()}
                        </span>
                      </div>
                      <div className="tabular" style={{ fontSize: 18, fontWeight: 600 }}>
                        {formatPhp(p.amount_cad)}
                      </div>
                      <div style={{ fontSize: 14, color: 'var(--muted)' }}>Due {p.due_date}</div>
                      {p.status !== 'verified' && p.id !== activePayId && (
                        <button
                          type="button"
                          className="pub-btn"
                          style={{ marginTop: 10, padding: '8px 14px' }}
                          onClick={() => {
                            setActivePayId(p.id);
                            setReceiptUploaded(false);
                          }}
                        >
                          Pay this installment
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </aside>
          </div>
        ) : viewMode === 'lookup' ? (
          <div className="pub-two-col">
            <form onSubmit={handleLookup} className="pub-panel-white" style={{ gridColumn: '1 / span 7', display: 'grid', gap: 16 }}>
              <h2 className="pub-coach-name" style={{ fontSize: 32 }}>
                Look up your booking
              </h2>
              <p style={{ margin: 0, color: 'var(--muted)' }}>
                Enter your registration reference code and email to view your QR Ph payment code, check verification
                status, or upload an installment receipt.
              </p>
              <div>
                <label className="pub-field-label" htmlFor="lk-ref">
                  Booking reference code
                </label>
                <input
                  id="lk-ref"
                  required
                  className="pub-input"
                  placeholder="e.g. MSC-2026-1006"
                  value={lookupRef}
                  onChange={(e) => setLookupRef(e.target.value)}
                />
              </div>
              <div>
                <label className="pub-field-label" htmlFor="lk-email">
                  Email used during registration
                </label>
                <input
                  id="lk-email"
                  type="email"
                  required
                  className="pub-input"
                  placeholder="you@example.ph"
                  value={lookupEmail}
                  onChange={(e) => setLookupEmail(e.target.value)}
                />
              </div>
              <div>
                <button type="submit" className="pub-btn" disabled={lookingUp}>
                  {lookingUp ? 'Searching…' : 'Find booking'}
                </button>
              </div>
            </form>

            <aside className="pub-panel" style={{ gridColumn: '8 / span 5' }}>
              <h3 className="pub-coach-name" style={{ fontSize: 28, marginBottom: 12 }}>
                Sample lookup to try
              </h3>
              <p style={{ margin: '0 0 8px' }}>
                <strong>Reference:</strong> MSC-2026-1006
              </p>
              <p style={{ margin: '0 0 14px' }}>
                <strong>Email:</strong> carlo.tan@example.ph
              </p>
              <button
                type="button"
                className="pub-btn pub-btn-dark"
                onClick={() => {
                  setLookupRef('MSC-2026-1006');
                  setLookupEmail('carlo.tan@example.ph');
                }}
              >
                Fill sample booking
              </button>
            </aside>
          </div>
        ) : (
          <div className="pub-two-col">
            <form onSubmit={handleSubmitRegistration} className="pub-panel-white" style={{ gridColumn: '1 / span 8' }}>
              <h2 className="pub-coach-name" style={{ fontSize: 32, marginBottom: 18 }}>
                Player details &amp; session selection
              </h2>

              <div className="pub-form-grid">
                <div>
                  <label htmlFor="pl-name" className="pub-field-label">
                    Player full name
                  </label>
                  <input
                    id="pl-name"
                    required
                    className="pub-input"
                    placeholder="Juan Dela Cruz"
                    value={playerForm.full_name}
                    onChange={(e) => setPlayerForm({ ...playerForm, full_name: e.target.value })}
                  />
                </div>

                <div>
                  <label htmlFor="pl-email" className="pub-field-label">
                    Email address (for confirmation &amp; receipts)
                  </label>
                  <input
                    id="pl-email"
                    type="email"
                    required
                    className="pub-input"
                    placeholder="player@example.ph"
                    value={playerForm.email}
                    onChange={(e) => setPlayerForm({ ...playerForm, email: e.target.value })}
                  />
                </div>

                <div>
                  <label htmlFor="pl-phone" className="pub-field-label">
                    Mobile number (PH)
                  </label>
                  <input
                    id="pl-phone"
                    required
                    className="pub-input"
                    placeholder="+63 917 555 0100"
                    value={playerForm.phone}
                    onChange={(e) => setPlayerForm({ ...playerForm, phone: e.target.value })}
                  />
                </div>

                <div>
                  <label htmlFor="pl-skill" className="pub-field-label">
                    Skill level
                  </label>
                  <select
                    id="pl-skill"
                    className="pub-select"
                    value={playerForm.skill_level}
                    onChange={(e) => setPlayerForm({ ...playerForm, skill_level: e.target.value })}
                  >
                    <option>Youth Beginner</option>
                    <option>Intermediate</option>
                    <option>Competitive U15</option>
                    <option>Competitive U17</option>
                    <option>Adult Recreational</option>
                    <option>Adult Competitive</option>
                  </select>
                </div>

                <div className="pub-form-full">
                  <label htmlFor="sel-program" className="pub-field-label">
                    Training program
                  </label>
                  <select
                    id="sel-program"
                    className="pub-select"
                    value={selectedProgramId}
                    onChange={(e) => setSelectedProgramId(Number(e.target.value))}
                  >
                    {(overview?.programs || []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatPhp(p.fee_cad)}
                      </option>
                    ))}
                  </select>
                </div>

                {activeProgram?.category === 'individual' ? (
                  <>
                    <div>
                      <label htmlFor="sel-coach" className="pub-field-label">
                        Preferred coach
                      </label>
                      <select
                        id="sel-coach"
                        className="pub-select"
                        value={selectedCoachId}
                        onChange={(e) => {
                          setSelectedCoachId(Number(e.target.value));
                          setSelectedSlot(null);
                        }}
                      >
                        {(overview?.coaches || []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.full_name} ({formatPhp(c.hourly_rate_cad)}/hr)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sel-slot-date" className="pub-field-label">
                        First session date ({tzAbbr})
                      </label>
                      <input
                        id="sel-slot-date"
                        type="date"
                        className="pub-input"
                        value={slotDate}
                        onChange={(e) => {
                          setSlotDate(e.target.value);
                          setSelectedSlot(null);
                        }}
                      />
                    </div>
                    <div className="pub-form-full">
                      <span className="pub-field-label">
                        Pick initial 1-on-1 slot in Philippine Time ({tzAbbr}) — conflict-checked live
                      </span>
                      <div className="pub-slots-grid">
                        {slots.map((slot) => {
                          const isSelected = selectedSlot?.start === slot.start;
                          return (
                            <button
                              key={slot.start}
                              type="button"
                              disabled={!slot.available}
                              className="pub-slot-btn"
                              style={
                                isSelected
                                  ? { background: 'var(--accent)', color: '#ffffff' }
                                  : { background: 'var(--bg)' }
                              }
                              onClick={() => setSelectedSlot({ start: slot.start, end: slot.end })}
                            >
                              <span className="pub-slot-time">
                                {slot.start}–{slot.end}
                              </span>
                              <span
                                className="pub-slot-meta"
                                style={isSelected ? { color: 'rgba(255,255,255,0.9)' } : undefined}
                              >
                                {slot.available ? (isSelected ? 'Selected' : 'Available') : slot.note}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="pub-form-full">
                    <label htmlFor="sel-batch" className="pub-field-label">
                      Season &amp; batch (Philippine Time)
                    </label>
                    <select
                      id="sel-batch"
                      className="pub-select"
                      value={selectedBatchId}
                      onChange={(e) => setSelectedBatchId(Number(e.target.value))}
                    >
                      {matchingBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.season_name}: {b.name} ({b.day_of_week} {b.start_time}–{b.end_time}) —{' '}
                          {b.capacity.is_full
                            ? `FULL (Waitlist #${b.capacity.waitlist_count + 1})`
                            : `${b.capacity.available_spots}/${b.capacity.max_capacity} seats open`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeProgram?.allow_installments ? (
                  <div className="pub-form-full">
                    <span className="pub-field-label">Payment schedule (QR Ph · PHP)</span>
                    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                        <input
                          type="radio"
                          name="plan"
                          checked={paymentPlan === 'full'}
                          onChange={() => setPaymentPlan('full')}
                        />
                        Pay in full ({formatPhp(totalFee)})
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                        <input
                          type="radio"
                          name="plan"
                          checked={paymentPlan === 'installment'}
                          onChange={() => setPaymentPlan('installment')}
                        />
                        {activeProgram.installment_count} scheduled installments (
                        {formatPhp(totalFee / activeProgram.installment_count)} now)
                      </label>
                    </div>
                  </div>
                ) : null}

                <div className="pub-form-full">
                  <label htmlFor="reg-notes" className="pub-field-label">
                    Coaching notes or goals (optional)
                  </label>
                  <textarea
                    id="reg-notes"
                    rows={2}
                    className="pub-textarea"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>

                <div className="pub-form-full" style={{ background: 'var(--bg)', padding: 16 }}>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: 15 }}>
                    <input
                      type="checkbox"
                      checked={acceptPolicy}
                      onChange={(e) => setAcceptPolicy(e.target.checked)}
                      style={{ marginTop: 4 }}
                    />
                    <span>
                      I accept the Manila Shuttle Club{' '}
                      <Link to="/policies" target="_blank" style={{ textDecoration: 'underline' }}>
                        Payment, Cancellation, Refund &amp; Privacy Policies (v{overview?.settings.policy_version || '2026.1'})
                      </Link>{' '}
                      and understand that QR Ph receipt upload is mandatory to confirm enrollment.
                    </span>
                  </label>
                </div>
              </div>

              <div style={{ marginTop: 22 }}>
                <button type="submit" className="pub-btn" disabled={submitting}>
                  {submitting
                    ? 'Reserving…'
                    : activeBatch?.capacity.is_full && activeProgram?.category !== 'individual'
                      ? 'Join batch waitlist'
                      : 'Hold seat & display QR Ph code'}
                </button>
              </div>
            </form>

            <aside className="pub-panel" style={{ gridColumn: '9 / span 4' }}>
              <h2 className="pub-coach-name" style={{ fontSize: 28, marginBottom: 14 }}>
                Booking summary
              </h2>
              <p style={{ margin: '0 0 8px' }}>
                <strong>Player:</strong> {playerForm.full_name || '—'}
              </p>
              <p style={{ margin: '0 0 8px' }}>
                <strong>Program:</strong> {activeProgram?.name || '—'}
              </p>
              {activeProgram?.category !== 'individual' && activeBatch && (
                <p style={{ margin: '0 0 8px' }}>
                  <strong>Batch:</strong> {activeBatch.name} ({activeBatch.capacity.available_spots} open of{' '}
                  {activeBatch.capacity.max_capacity})
                </p>
              )}
              {activeProgram?.category === 'individual' && selectedSlot && (
                <p style={{ margin: '0 0 8px' }}>
                  <strong>Initial slot:</strong> {slotDate} {selectedSlot.start}–{selectedSlot.end} {tzAbbr}
                </p>
              )}
              <p style={{ margin: '14px 0 6px', fontSize: 14, color: 'var(--muted)' }}>Due on registration</p>
              <div className="tabular" style={{ fontSize: 32, fontWeight: 700, color: 'var(--accent)' }}>
                {formatPhp(dueNow)}
              </div>
              <p style={{ margin: '10px 0 0', fontSize: 14, color: 'var(--muted)' }}>
                Total program fee: {formatPhp(totalFee)} PHP · Pay via QR Ph (GCash, Maya, BPI, BDO, UnionBank).
              </p>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
