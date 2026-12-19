/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

/*
 * Keeps CSS visual-viewport variables (--vvh, --vv-top, data-kb="open") in sync with
 * mobile soft keyboards and ensures focused inputs (plus their adjacent error text)
 * scroll cleanly above the on-screen keyboard on Android/mobile WebViews.
 */
export function installMobileViewport(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}

  const root = document.documentElement
  const vv = window.visualViewport
  let maxHeight = window.innerHeight
  let scrollTimer = 0

  const syncViewport = () => {
    const h = vv ? vv.height : window.innerHeight
    const top = vv ? vv.offsetTop : 0
    if (window.innerHeight > maxHeight) maxHeight = window.innerHeight
    root.style.setProperty('--vvh', `${Math.round(h)}px`)
    root.style.setProperty('--vv-top', `${Math.round(top)}px`)

    const kbOpen = maxHeight - h > 120 || (vv ? window.innerHeight - vv.height > 120 : false)
    if (kbOpen) {
      root.dataset.kb = 'open'
    } else {
      delete root.dataset.kb
    }
  }

  const ensureFocusedVisible = () => {
    const el = document.activeElement
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return
    if (el.readOnly) return
    if (window.innerWidth >= 560 && window.innerHeight > 500) return

    window.clearTimeout(scrollTimer)
    scrollTimer = window.setTimeout(() => {
      // Scroll the enclosing field wrapper so the input and any inline error below it stay visible.
      const target =
        el.closest(
          '.qm-auth-field, .qm-pwd-form, .qm-sheet-search, .qm-api-port-block, .qm-license-field, .qm-admin-extend-box',
        ) ?? el
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }, 80)
  }

  const onResize = () => {
    syncViewport()
    ensureFocusedVisible()
  }

  const onOrientation = () => {
    maxHeight = window.innerHeight
    syncViewport()
  }

  syncViewport()
  vv?.addEventListener('resize', onResize)
  vv?.addEventListener('scroll', syncViewport)
  window.addEventListener('resize', onResize)
  window.addEventListener('orientationchange', onOrientation)
  document.addEventListener('focusin', ensureFocusedVisible)

  return () => {
    window.clearTimeout(scrollTimer)
    vv?.removeEventListener('resize', onResize)
    vv?.removeEventListener('scroll', syncViewport)
    window.removeEventListener('resize', onResize)
    window.removeEventListener('orientationchange', onOrientation)
    document.removeEventListener('focusin', ensureFocusedVisible)
  }
}
