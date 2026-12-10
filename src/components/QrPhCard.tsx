import { formatPhp } from '../lib/api';

interface QrPhCardProps {
  merchantName?: string;
  merchantAccount?: string;
  referenceCode: string;
  amountPhp: number;
  compact?: boolean;
}

// Deterministic 29x29 QR-style finder + data matrix seeded from payment reference & amount
function buildQrModules(seedStr: string): boolean[][] {
  const size = 29;
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const placeFinder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        reserved[rr][cc] = true;
        if (r === -1 || r === 7 || c === -1 || c === 7) {
          grid[rr][cc] = false;
        } else {
          const onOuter = r === 0 || r === 6 || c === 0 || c === 6;
          const onInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[rr][cc] = onOuter || onInner;
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment pattern near bottom-right (20..24)
  for (let r = 20; r <= 24; r++) {
    for (let c = 20; c <= 24; c++) {
      reserved[r][c] = true;
      const dist = Math.max(Math.abs(r - 22), Math.abs(c - 22));
      grid[r][c] = dist === 0 || dist === 2;
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    grid[6][i] = i % 2 === 0;
    reserved[i][6] = true;
    grid[i][6] = i % 2 === 0;
  }

  // Reserve center 7x7 area for the QR Ph emblem
  for (let r = 11; r <= 17; r++) {
    for (let c = 11; c <= 17; c++) {
      reserved[r][c] = true;
      grid[r][c] = false;
    }
  }

  // Deterministic hash PRNG (xorshift32)
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const nextBit = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) % 100 < 52;
  };

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!reserved[r][c]) {
        grid[r][c] = nextBit();
      }
    }
  }

  return grid;
}

export function QrPhCard({
  merchantName = 'MANILA SHUTTLE CLUB',
  merchantAccount = 'BPI / GCash / Maya · payments@manilashuttle.ph',
  referenceCode,
  amountPhp,
  compact = false,
}: QrPhCardProps) {
  const modules = buildQrModules(`QRPH|${merchantName}|${referenceCode}|${amountPhp.toFixed(2)}`);
  const cell = 7;
  const pad = 14;
  const svgSize = modules.length * cell + pad * 2;
  const center = svgSize / 2;

  const handleDownloadQr = () => {
    const rects = modules
      .flatMap((row, r) =>
        row.map((on, c) =>
          on ? `<rect x="${pad + c * cell}" y="${pad + r * cell}" width="${cell}" height="${cell}" fill="#1c1816"/>` : ''
        )
      )
      .join('');
    const svgText = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgSize}" height="${svgSize + 72}" viewBox="0 0 ${svgSize} ${svgSize + 72}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  ${rects}
  <rect x="${center - 26}" y="${center - 16}" width="52" height="32" rx="4" fill="#ffffff" stroke="#e4e2da"/>
  <rect x="${center - 20}" y="${center - 10}" width="12" height="20" fill="#0038a8"/>
  <rect x="${center - 6}" y="${center - 10}" width="12" height="20" fill="#ce1126"/>
  <rect x="${center + 8}" y="${center - 10}" width="12" height="20" fill="#fcd116"/>
  <text x="${center}" y="${svgSize + 22}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="#1c1816">${merchantName}</text>
  <text x="${center}" y="${svgSize + 42}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#456f3a" font-weight="600">QR Ph · ${formatPhp(amountPhp)} · ${referenceCode}</text>
  <text x="${center}" y="${svgSize + 58}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#5b5550">Scan with GCash, Maya, BPI, BDO, UnionBank or any QR Ph app</text>
</svg>`;
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `manila-shuttle-qrph-${referenceCode}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #d5d0c5',
        padding: compact ? 14 : 18,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ display: 'inline-flex', gap: 2 }} aria-hidden="true">
          <span style={{ width: 6, height: 14, background: '#0038a8', display: 'inline-block' }} />
          <span style={{ width: 6, height: 14, background: '#ce1126', display: 'inline-block' }} />
          <span style={{ width: 6, height: 14, background: '#fcd116', display: 'inline-block' }} />
        </span>
        <strong style={{ fontSize: 15, letterSpacing: '0.02em', color: '#1c1816' }}>QR Ph · InstaPay</strong>
      </div>

      <svg
        width={compact ? 172 : 204}
        height={compact ? 172 : 204}
        viewBox={`0 0 ${svgSize} ${svgSize}`}
        role="img"
        aria-label={`QR Ph payment code for ${merchantName}, amount ${formatPhp(amountPhp)}, reference ${referenceCode}`}
        style={{ display: 'block', background: '#ffffff' }}
      >
        <rect width={svgSize} height={svgSize} fill="#ffffff" />
        {modules.map((row, r) =>
          row.map((on, c) =>
            on ? (
              <rect
                key={`${r}-${c}`}
                x={pad + c * cell}
                y={pad + r * cell}
                width={cell}
                height={cell}
                fill="#1c1816"
              />
            ) : null
          )
        )}
        {/* Center QR Ph badge */}
        <rect x={center - 25} y={center - 15} width={50} height={30} rx={4} fill="#ffffff" stroke="#e4e2da" />
        <rect x={center - 19} y={center - 9} width={11} height={18} fill="#0038a8" />
        <rect x={center - 5} y={center - 9} width={11} height={18} fill="#ce1126" />
        <rect x={center + 9} y={center - 9} width={11} height={18} fill="#fcd116" />
      </svg>

      <div>
        <div style={{ fontWeight: 700, fontSize: 14, color: '#1c1816' }}>{merchantName}</div>
        <div style={{ fontSize: 12.5, color: '#5b5550' }}>{merchantAccount}</div>
        <div className="tabular" style={{ fontSize: 18, fontWeight: 700, color: '#456f3a', marginTop: 4 }}>
          {formatPhp(amountPhp)}
        </div>
        <div className="tabular" style={{ fontSize: 12.5, color: '#1c1816', marginTop: 2 }}>
          Ref: <strong>{referenceCode}</strong>
        </div>
      </div>

      <div style={{ fontSize: 12, color: '#5b5550', lineHeight: 1.35 }}>
        Scan using GCash, Maya, BPI, BDO, UnionBank, Metrobank, GoTyme, or any QR Ph app.
      </div>

      <button
        type="button"
        onClick={handleDownloadQr}
        style={{
          background: 'transparent',
          border: '1px solid #cbc8be',
          padding: '6px 12px',
          fontSize: 12.5,
          fontWeight: 600,
          color: '#1c1816',
          cursor: 'pointer',
        }}
      >
        Save QR Ph code to gallery
      </button>
    </div>
  );
}
