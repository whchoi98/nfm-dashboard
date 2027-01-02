// Two connected paths trace the N of Network Flow Monitor.
export default function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 36 36" className="shrink-0">
      <rect width="36" height="36" rx="10" fill="var(--ui-action)" />
      <path d="M9 26V11a1 1 0 0 1 1.7-.7l14.6 15.4A1 1 0 0 0 27 25V10" fill="none" stroke="white" strokeWidth="3.2" />
      <g fill="white">
        <circle cx="9" cy="26" r="2.8" />
        <circle cx="27" cy="10" r="2.8" />
        <circle cx="18" cy="18" r="3.2" />
      </g>
    </svg>
  );
}
