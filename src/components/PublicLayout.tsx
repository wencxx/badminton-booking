import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { ClubMark } from './ClubMark';
import { useAuth } from '../lib/authContext';

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  const portalHref = user && user.role !== 'parent' ? '/admin' : '/login';
  const portalLabel = user && user.role !== 'parent' ? 'Admin Portal' : 'Staff Login';

  return (
    <div className="pub-shell" id="top">
      <header className="pub-header">
        <div className="pub-wrap pub-header-inner">
          <Link to="/" className="pub-wordmark">
            <ClubMark size={24} />
            <span>Manila Shuttle Club</span>
          </Link>

          <nav className={`pub-nav ${menuOpen ? 'mobile-open' : ''}`} aria-label="Primary navigation">
            <NavLink to="/programs" onClick={() => setMenuOpen(false)}>
              Programs
            </NavLink>
            <NavLink to="/coaches" onClick={() => setMenuOpen(false)}>
              Coaches
            </NavLink>
            <NavLink to="/about" onClick={() => setMenuOpen(false)}>
              About
            </NavLink>
            <NavLink to="/policies" onClick={() => setMenuOpen(false)}>
              Policies
            </NavLink>
            <NavLink to="/contact" onClick={() => setMenuOpen(false)}>
              Contact
            </NavLink>
          </nav>

          <div className="pub-nav-actions">
            <Link to={portalHref} className="pub-link-plain">
              {portalLabel}
            </Link>
            <Link to="/register" className="pub-btn">
              Book &amp; Register
            </Link>
            <button
              type="button"
              className="pub-mobile-toggle"
              aria-label="Toggle navigation menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>
      </header>

      <main>{children}</main>

      <footer className="pub-footer">
        <div className="pub-wrap">
          <div className="pub-footer-top">
            <div className="pub-footer-notes">
              <div>
                <strong>Court Hall</strong>
                485 Chino Roces Ave., Makati
                <br />
                Metro Manila 1231, Philippines
              </div>
              <div>
                <strong>Coaching Hours</strong>
                Mon–Fri 09:00–21:00
                <br />
                Sat–Sun 09:00–17:00 (Philippine Time)
              </div>
              <div>
                <strong>QR Ph Payments</strong>
                GCash · Maya · BPI · BDO · UnionBank
                <br />
                Instant verification · PHP
              </div>
            </div>
            <div className="pub-footer-top-right">
              <a href="#top">Back to top</a>
            </div>
          </div>

          <a href="mailto:desk@manilashuttle.ph" className="pub-footer-display">
            desk<wbr />@manilashuttle.ph
          </a>

          <div className="pub-footer-meta">
            <div className="pub-footer-nav">
              <Link to="/programs">Schedule &amp; Pricing</Link>
              <Link to="/coaches">Our Coaches</Link>
              <Link to="/about">Achievements &amp; News</Link>
              <Link to="/policies">Refund Policy</Link>
              <Link to="/register?view=lookup">Check Booking</Link>
              <Link to="/admin">Admin Portal</Link>
            </div>
            <div>Manila Shuttle Club · Makati City, Metro Manila, Philippines · Asia/Manila</div>
          </div>
        </div>
      </footer>
    </div>
  );
}
