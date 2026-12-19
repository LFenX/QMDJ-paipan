export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      className="qm-brand-mark"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <rect x="7" y="7" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.55" />
      <rect x="13.75" y="7" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.82" />
      <rect x="20.5" y="7" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.55" />
      <rect x="7" y="13.75" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.82" />
      <rect x="13.75" y="13.75" width="4.5" height="4.5" rx="1" fill="#faf9f5" />
      <rect x="20.5" y="13.75" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.82" />
      <rect x="7" y="20.5" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.55" />
      <rect x="13.75" y="20.5" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.82" />
      <rect x="20.5" y="20.5" width="4.5" height="4.5" rx="1" fill="#faf9f5" opacity="0.55" />
    </svg>
  )
}
