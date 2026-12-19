/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

export type Theme = 'light' | 'dark'

const THEME_COOKIE_NAME = 'qmdj-theme'
const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/*
 * The desktop host listens on a random localhost port on each launch. Storing the theme
 * in a host-scoped cookie instead of localStorage keeps the preference across restarts
 * because cookies on 127.0.0.1 are shared across ports.
 */
export function readStoredTheme(rawCookie?: string): Theme | null {
  try {
    const source = rawCookie ?? (typeof document !== 'undefined' ? document.cookie : '')
    if (!source) return null
    for (const part of source.split(';')) {
      const trimmed = part.trim()
      if (!trimmed.startsWith(`${THEME_COOKIE_NAME}=`)) continue
      const value = trimmed.slice(THEME_COOKIE_NAME.length + 1)
      if (value === 'light' || value === 'dark') return value
    }
    return null
  } catch {
    return null
  }
}

export function resolveInitialTheme(): Theme {
  const stored = readStoredTheme()
  if (stored) return stored
  if (typeof document !== 'undefined') {
    const current = document.documentElement.dataset.theme
    if (current === 'light' || current === 'dark') return current
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

export function applyTheme(theme: Theme, persist = true): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#262624' : '#faf9f5')
    }
    if (persist) {
      try {
        document.cookie = `${THEME_COOKIE_NAME}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; SameSite=Strict`
      } catch {
        // Keep in-memory theme working even if cookies are restricted.
      }
    }
  }
}
