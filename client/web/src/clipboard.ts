/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

export const CLIPBOARD_FALLBACK_TIMEOUT_MS = 1000

function focusQuietly(el: HTMLElement | null): void {
  if (!el || !el.isConnected) return
  try {
    el.focus({ preventScroll: true })
  } catch {
    try {
      el.focus()
    } catch {
      // Ignore focus failures on detached or non-focusable nodes.
    }
  }
}

/*
 * Runs document.execCommand('copy') synchronously inside the tap/click gesture before any await.
 * Older Android WebViews (e.g. Android 8 / WebView 69) expire the user gesture while awaiting
 * a rejected navigator.clipboard.writeText() call, causing a later execCommand fallback to fail.
 * Appends inside the active dialog (when present) and restores focus so popovers never close.
 */
export function copyTextSync(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    return false
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const host = previousFocus?.closest('[role="dialog"]') ?? document.body
  if (!host) return false

  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.tabIndex = -1
  area.setAttribute('aria-hidden', 'true')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.width = '1px'
  area.style.height = '1px'
  area.style.padding = '0'
  area.style.border = '0'
  area.style.opacity = '0'
  area.style.pointerEvents = 'none'
  area.style.fontSize = '16px'

  let ok = false
  host.appendChild(area)
  try {
    focusQuietly(area)
    area.select()
    area.setSelectionRange(0, text.length)
    ok = Boolean(document.execCommand('copy'))
  } catch {
    ok = false
  } finally {
    if (area.parentNode) {
      area.parentNode.removeChild(area)
    }
    focusQuietly(previousFocus)
  }

  return ok
}

export function copyText(
  text: string,
  timeoutMs = CLIPBOARD_FALLBACK_TIMEOUT_MS,
): Promise<boolean> {
  if (copyTextSync(text)) {
    return Promise.resolve(true)
  }

  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return Promise.resolve(false)
  }

  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }

    const timer = setTimeout(() => finish(false), timeoutMs)

    try {
      navigator.clipboard.writeText(text).then(
        () => finish(true),
        () => finish(false),
      )
    } catch {
      finish(false)
    }
  })
}
