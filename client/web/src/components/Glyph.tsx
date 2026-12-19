/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

/* Every glyph uses the same 20px grid and 1.5px stroke weight as lgmon. */
const PATHS = {
  grid: 'M3.5 3.5h3.5v3.5H3.5zM8.25 3.5h3.5v3.5h-3.5zM13 3.5h3.5v3.5H13zM3.5 8.25h3.5v3.5H3.5zM8.25 8.25h3.5v3.5h-3.5zM13 8.25h3.5v3.5H13zM3.5 13h3.5v3.5H3.5zM8.25 13h3.5v3.5h-3.5zM13 13h3.5v3.5H13z',
  user: 'M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4.5 16.5a5.5 5.5 0 0 1 11 0',
  sun: 'M10 13.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1 1M14.3 14.3l1 1M4.7 15.3l1-1M14.3 5.7l1-1',
  moon: 'M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z',
  lock: 'M5.5 9h9v7.5h-9zM7.5 9V6.5a2.5 2.5 0 0 1 5 0V9',
  refresh: 'M15.5 8A6 6 0 0 0 4.6 6.5M4.5 12a6 6 0 0 0 10.9 1.5M15.5 4v4h-4M4.5 16v-4h4',
  settings: 'M4 6h7M14 6h2M4 14h2M9 14h7M12.5 4.5v3M7.5 12.5v3',
  compass: 'M10 16.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM12.6 7.4l-1.4 3.8-3.8 1.4 1.4-3.8z',
  mail: 'M3.5 5.5h13v9h-13zM4 6l6 4.8L16 6',
  key: 'M10 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9.2 10.8L16 4M13.5 6.5l2 2M12 8l1.5 1.5',
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  edit: 'M12.5 4.5l3 3-8 8H4.5v-3zM11 6l3 3',
  upload: 'M10 13V4.5M6.5 8L10 4.5 13.5 8M4.5 13v2.5h11V13',
  download: 'M10 3v10M6 9l4 4 4-4M4 17h12',
  copy: 'M7 7h8.5v9.5H7zM4.5 13V4.5H13',
  search: 'M9 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM13.2 13.2L16.5 16.5',
  shield: 'M10 2.75l6 2.5v4.5c0 3.7-2.55 6.4-6 7.5-3.45-1.1-6-3.8-6-7.5v-4.5z',
  close: 'M5.5 5.5l9 9M14.5 5.5l-9 9',
  clock: 'M10 3.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM10 6.5V10l2.5 1.6',
} as const

export type GlyphName = keyof typeof PATHS

export function Glyph({
  name,
  size = 16,
  className,
}: {
  name: GlyphName
  size?: number
  className?: string
}) {
  return (
    <svg
      className={className ? `qm-glyph ${className}` : 'qm-glyph'}
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
