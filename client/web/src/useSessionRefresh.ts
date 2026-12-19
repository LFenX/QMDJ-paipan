/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useRef } from 'react'
import { ApiError } from './api/client'
import type { ApiClient } from './api/client'
import type { Account, License } from './api/types'

// Startup returns cached local state first while the backend verifies asynchronously,
// so follow up at 3s and 15s, then steady-state every 5 minutes and on window focus.
export const SESSION_REFRESH_INITIAL_DELAYS_MS = [3_000, 15_000] as const
export const SESSION_REFRESH_INTERVAL_MS = 5 * 60 * 1000

export interface SessionRefreshOptions {
  api: ApiClient
  enabled: boolean
  onAccountRefreshed: (account: Account) => void
  onLicenseRefreshed: (license: License) => void
  onSignedOut: (account: Account) => void
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

export function useSessionRefresh({
  api,
  enabled,
  onAccountRefreshed,
  onLicenseRefreshed,
  onSignedOut,
}: SessionRefreshOptions): void {
  const callbacksRef = useRef({
    onAccountRefreshed,
    onLicenseRefreshed,
    onSignedOut,
  })
  callbacksRef.current = {
    onAccountRefreshed,
    onLicenseRefreshed,
    onSignedOut,
  }

  useEffect(() => {
    if (!enabled) return

    let disposed = false
    let inFlight = false
    let timer: number | undefined
    let activeController: AbortController | null = null
    let stage = 0

    async function refresh() {
      if (disposed || inFlight || isDocumentHidden()) return
      inFlight = true
      const controller = new AbortController()
      activeController = controller
      try {
        const nextAccount = await api.getAccount(controller.signal)
        if (disposed || controller.signal.aborted) return
        if (!nextAccount.signed_in) {
          callbacksRef.current.onSignedOut(nextAccount)
          return
        }
        callbacksRef.current.onAccountRefreshed(nextAccount)

        // Read /api/license sequentially after /api/account so at most one refresh request runs at a time.
        const nextLicense = await api.getLicense(controller.signal)
        if (disposed || controller.signal.aborted) return
        callbacksRef.current.onLicenseRefreshed(nextLicense)
      } catch (err) {
        if (disposed || controller.signal.aborted) return
        // 401 bad_token and 403 sign_in_required already invoke ApiClient's global callbacks;
        // transient network failures and 404 (older backends without /api/license) stay silent.
        if (err instanceof ApiError) return
      } finally {
        if (activeController === controller) {
          activeController = null
        }
        inFlight = false
      }
    }

    function nextDelayMs(): number {
      if (stage === 0) return SESSION_REFRESH_INITIAL_DELAYS_MS[0]
      if (stage === 1) {
        return SESSION_REFRESH_INITIAL_DELAYS_MS[1] - SESSION_REFRESH_INITIAL_DELAYS_MS[0]
      }
      return SESSION_REFRESH_INTERVAL_MS
    }

    function scheduleNext() {
      if (disposed) return
      timer = window.setTimeout(() => {
        stage += 1
        scheduleNext()
        void refresh()
      }, nextDelayMs())
    }

    const onFocusOrVisible = () => {
      if (isDocumentHidden()) return
      void refresh()
    }

    scheduleNext()
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)

    return () => {
      disposed = true
      if (timer !== undefined) {
        window.clearTimeout(timer)
      }
      activeController?.abort()
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
    }
  }, [api, enabled])
}
