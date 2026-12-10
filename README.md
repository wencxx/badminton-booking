# Manila Shuttle Club — Coaching & Appointment Booking System

A full-stack badminton coaching, multi-child family registration, coach calendar scheduling (`Asia/Manila`), QR Ph receipt verification (PHP), waitlist, attendance, email notification, and Excel/CSV reporting platform built for a Philippine badminton club in Makati City, Metro Manila.

## Architecture & Stack
- **Frontend:** React 19 + TypeScript + Vite + React Router (`src/`)
- **Backend:** Express 5 + Node 24 built-in SQLite (`node:sqlite`, `server/`)
- **Storage:** Persistent SQLite database in `data/club.db`, QR Ph receipt uploads in `data/uploads/`, and on-demand database snapshots in `data/backups/`
- **Timezone & Currency:** All court slots, batch schedules, hold deadlines, and logs anchor to **Philippine Standard Time (`Asia/Manila`, PHT)** with all pricing in **Philippine Pesos (`PHP` / `₱`)**.

## Quick Start
```bash
npm install
npm run build
npm start
```
Then open `http://localhost:4000`.

For development with hot reload:
```bash
npm run dev
```

## Demo Accounts (Seeded Automatically on First Boot)
| Role | Email | Password | Portal |
| --- | --- | --- | --- |
| Administrator (Maricel Santos) | `admin@manilashuttle.ph` | `Admin123!` | `/admin` |
| Head Coach (Marco Villanueva) | `marco@manilashuttle.ph` | `Coach123!` | `/admin` |

Players register and upload QR Ph receipts directly on `/register` (and look up existing bookings via reference code + email—no Parent Portal login required).

## Testing
```bash
npm test
```

## Environment Variables (Optional for Production Deployment)
- `PORT` — HTTP server port (default `4000`)
- `FBC_DATA_DIR` — Persistent directory for SQLite DB, receipt uploads, and backups (default `./data`)
- `NODE_ENV` — Set to `production` behind HTTPS so session cookies enforce `Secure`
- `SMTP_HOST` — Optional SMTP integration flag for outbound automated email delivery

## Sample Content to Replace Before Launch
- Club name, Makati street address (`485 Chino Roces Avenue, Makati City, Metro Manila 1231`), phone number, and transfer recipient (`payments@manilashuttle.ph`) — all editable directly inside **Admin Portal → Website CMS**.
- Seeded coaches (`Marco Villanueva`, `Bianca Lim`, `Rafael Mendoza`), sample families, achievements, and news announcements.
- Generated editorial club photographs in `public/images/`.
