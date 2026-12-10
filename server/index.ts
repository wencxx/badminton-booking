import { createApp } from './app.ts';
import { initDb } from './db.ts';
import { releaseExpiredHolds } from './holds.ts';
import { CLUB_TIMEZONE } from './time.ts';

initDb();

// Background sweep every 30s to automatically release expired temporary seat holds
setInterval(() => {
  try {
    releaseExpiredHolds();
  } catch (err) {
    console.error('Hold sweep error:', err);
  }
}, 30_000).unref();

const PORT = Number(process.env.PORT || 4000);
const app = createApp();

app.listen(PORT, () => {
  console.log(`Manila Shuttle Club server running on http://localhost:${PORT} (${CLUB_TIMEZONE})`);
});
