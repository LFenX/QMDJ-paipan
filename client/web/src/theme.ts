/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

export type Theme = 'light' | 'dark'

const THEME_STORAGE_KEY = 'qmdj-theme'

export function readStoredTheme(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : null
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
  }
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Storage may be disabled in restricted webview contexts; keep in-memory state working.
    }
  }
}
