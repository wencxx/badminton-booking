export function ClubMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="pub-mark"
    >
      <rect x="2" y="2" width="24" height="24" fill="#456f3a" />
      <line x1="14" y1="2" x2="14" y2="26" stroke="#ffffff" strokeWidth="1.5" />
      <line x1="2" y1="14" x2="26" y2="14" stroke="#ffffff" strokeWidth="1.5" />
      <circle cx="14" cy="14" r="4.2" fill="#e5e1d8" stroke="#2a1d17" strokeWidth="1.4" />
    </svg>
  );
}
