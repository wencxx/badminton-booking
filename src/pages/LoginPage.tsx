import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/authContext';

export function LoginPage() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const completeLogin = async (email: string, password: string) => {
    setError('');
    setBusy(true);
    try {
      const res = await api<{ user: { role: string } }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      await refresh();
      if (res.user.role === 'admin' || res.user.role === 'coach') {
        navigate('/admin');
      } else {
        navigate('/register');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await completeLogin(form.email, form.password);
  };

  return (
    <div className="pub-wrap">
      <div className="pub-page-head">
        <h1 className="pub-page-title">Admin &amp; coach sign in</h1>
        <p className="pub-page-sub">
          Sign in to manage coach calendars in Philippine Time (PHT), verify QR Ph payment receipts, track attendance,
          and export club reports.
        </p>
      </div>

      <div className="pub-content-band pub-two-col">
        <form onSubmit={handleSubmit} className="pub-panel-white" style={{ gridColumn: '1 / span 7' }}>
          <h2 className="pub-coach-name" style={{ fontSize: 32, marginBottom: 18 }}>
            Staff credentials
          </h2>

          {error && <div className="pub-alert-err">{error}</div>}

          <div className="pub-form-grid">
            <div className="pub-form-full">
              <label className="pub-field-label" htmlFor="l-email">
                Email address
              </label>
              <input
                id="l-email"
                type="email"
                required
                className="pub-input"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="pub-form-full">
              <label className="pub-field-label" htmlFor="l-pass">
                Password
              </label>
              <input
                id="l-pass"
                type="password"
                required
                minLength={6}
                className="pub-input"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </div>
          </div>

          <div style={{ marginTop: 20 }}>
            <button type="submit" className="pub-btn" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in to Admin Portal'}
            </button>
          </div>
        </form>

        <aside className="pub-panel" style={{ gridColumn: '8 / span 5', display: 'grid', gap: 16 }}>
          <h2 className="pub-coach-name" style={{ fontSize: 30 }}>
            Quick staff access
          </h2>
          <p style={{ margin: 0, fontSize: 15, color: 'var(--muted)' }}>
            Sign in directly with seeded Manila Shuttle Club staff accounts:
          </p>

          <div style={{ background: 'var(--bg)', padding: 16 }}>
            <strong>Administrator (Maricel Santos)</strong>
            <div style={{ fontSize: 14, color: 'var(--muted)', marginBottom: 10 }}>
              admin@manilashuttle.ph · Admin123!
            </div>
            <button
              type="button"
              className="pub-btn"
              onClick={() => completeLogin('admin@manilashuttle.ph', 'Admin123!')}
            >
              Sign in as Admin
            </button>
          </div>

          <div style={{ background: 'var(--bg)', padding: 16 }}>
            <strong>Head Coach (Marco Villanueva)</strong>
            <div style={{ fontSize: 14, color: 'var(--muted)', marginBottom: 10 }}>
              marco@manilashuttle.ph · Coach123!
            </div>
            <button
              type="button"
              className="pub-btn pub-btn-dark"
              onClick={() => completeLogin('marco@manilashuttle.ph', 'Coach123!')}
            >
              Sign in as Coach
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
