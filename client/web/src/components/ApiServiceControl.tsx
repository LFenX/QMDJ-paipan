/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { ApiServiceStatus, AppPlatform, OfficialApiKey } from '../api/types'
import { copyText } from '../clipboard'
import { formatBeijingDateTime } from '../licenseFormat'
import { STRINGS } from '../strings'
import { Glyph } from './Glyph'

export type ApiPanelTab = 'official' | 'local'

export const API_TAB_STORAGE_KEY = 'qmdj-api-tab'
export const DEFAULT_OFFICIAL_URL = 'https://qmdj.lfen.ink'
export const MAX_OFFICIAL_KEYS = 5

const DEFAULT_STATUS: ApiServiceStatus = {
  running: false,
  port: 8765,
  url: '',
  requests: 0,
  error: '',
}

const POLL_INTERVAL_MS = 2000
const OFFICIAL_POLL_INTERVAL_MS = 10_000
const COPY_FEEDBACK_MS = 1800
const CONCURRENCY_MIN = 1
const CONCURRENCY_MAX = 256
const CONCURRENCY_DEFAULT = 4
const CONCURRENCY_STEP_DEBOUNCE_MS = 280

function parsePositiveIntDraft(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) ? num : null
}

type OfficialBlockKind = '' | 'offline' | 'sign_in' | 'license' | 'unsupported' | 'error'

type PendingDiscardAction =
  | { type: 'dismiss' }
  | { type: 'close'; restoreFocus: boolean }
  | { type: 'tab'; tab: ApiPanelTab }

interface FreshOfficialKey {
  key: string
  name: string
}

function readSavedTab(): ApiPanelTab {
  try {
    const raw = window.localStorage.getItem(API_TAB_STORAGE_KEY)
    if (raw === 'local' || raw === 'official') return raw
  } catch {
    // Restricted storage environments fall back to default tab.
  }
  return 'official'
}

function writeSavedTab(tab: ApiPanelTab): void {
  try {
    window.localStorage.setItem(API_TAB_STORAGE_KEY, tab)
  } catch {
    // Ignore storage write failures in private/restricted WebViews.
  }
}

function classifyOfficialError(err: unknown): { kind: OfficialBlockKind; message: string } {
  if (err instanceof ApiError) {
    if (err.code === 'sign_in_required') {
      return { kind: 'sign_in', message: err.message }
    }
    if (err.code === 'license_required') {
      return { kind: 'license', message: err.message }
    }
    if (err.status === 404 || err.code === 'not_found') {
      return { kind: 'unsupported', message: err.message }
    }
    if (
      err.code === 'network_error' ||
      err.code === 'auth_unavailable' ||
      err.code === 'service_not_configured' ||
      err.status === 0 ||
      err.status === 502 ||
      err.status === 503 ||
      err.status === 504
    ) {
      return { kind: 'offline', message: err.message }
    }
    return { kind: 'error', message: err.message }
  }
  return {
    kind: 'offline',
    message: err instanceof Error ? err.message : STRINGS.genericNetworkError,
  }
}

export interface ApiServiceControlProps {
  api: ApiClient
  active?: boolean
  platform?: AppPlatform
  onOpenSettings?: () => void
  onRequireSignIn?: () => void
}

export function ApiServiceControl({
  api,
  active = true,
  platform = 'windows',
  onOpenSettings,
  onRequireSignIn,
}: ApiServiceControlProps) {
  // Local API service state (preserved verbatim from ui-008, extended with concurrency in ui-020)
  const [status, setStatus] = useState<ApiServiceStatus>(DEFAULT_STATUS)
  const [unsupported, setUnsupported] = useState(false)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<ApiPanelTab>(() => readSavedTab())
  const [portDraft, setPortDraft] = useState(String(DEFAULT_STATUS.port))
  const [concurrencyDraft, setConcurrencyDraft] = useState('')
  const [concurrencyError, setConcurrencyError] = useState('')
  const [busy, setBusy] = useState(false)
  const [portError, setPortError] = useState('')
  const [panelError, setPanelError] = useState('')
  const [copied, setCopied] = useState(false)

  // Official API state (full key lives strictly in component state and is wiped on dismiss/close)
  const [officialUrl, setOfficialUrl] = useState(DEFAULT_OFFICIAL_URL)
  const [officialKeys, setOfficialKeys] = useState<OfficialApiKey[]>([])
  const [officialLoading, setOfficialLoading] = useState(false)
  const [officialRefreshing, setOfficialRefreshing] = useState(false)
  const [officialLoaded, setOfficialLoaded] = useState(false)
  const [officialBlock, setOfficialBlock] = useState<OfficialBlockKind>('')
  const [officialBlockMsg, setOfficialBlockMsg] = useState('')
  const [officialError, setOfficialError] = useState('')
  const [officialAddrCopied, setOfficialAddrCopied] = useState(false)
  const [openingOfficialDocs, setOpeningOfficialDocs] = useState(false)

  const [createOpen, setCreateOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [createError, setCreateError] = useState('')
  const [creatingKey, setCreatingKey] = useState(false)

  const [freshKey, setFreshKey] = useState<FreshOfficialKey | null>(null)
  const [freshKeyCopied, setFreshKeyCopied] = useState(false)
  const [freshCopyError, setFreshCopyError] = useState('')
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscardAction | null>(null)

  const [confirmDeleteId, setConfirmDeleteId] = useState('')
  const [deletingKeyId, setDeletingKeyId] = useState('')

  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const portInputRef = useRef<HTMLInputElement | null>(null)
  const concurrencyInputRef = useRef<HTMLInputElement | null>(null)
  const stepperRef = useRef<HTMLDivElement | null>(null)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const freshCopyBtnRef = useRef<HTMLButtonElement | null>(null)
  const busyRef = useRef(false)
  const portDirtyRef = useRef(false)
  const concurrencyDirtyRef = useRef(false)
  const concurrencyConfirmedRef = useRef<number | undefined>(undefined)
  const concurrencyPendingValRef = useRef<number | null>(null)
  const concurrencyInFlightValRef = useRef<number | null>(null)
  const concurrencyTimerRef = useRef<number | null>(null)
  const concurrencyAbortRef = useRef<AbortController | null>(null)
  const concurrencyReqIdRef = useRef(0)
  const copyTimerRef = useRef<number | null>(null)
  const officialAddrCopyTimerRef = useRef<number | null>(null)
  const officialControllerRef = useRef<AbortController | null>(null)
  const officialReqIdRef = useRef(0)
  const officialLoadedRef = useRef(false)
  const officialBlockRef = useRef<OfficialBlockKind>('')
  const officialRefreshingRef = useRef(false)
  const officialMutatingRef = useRef(false)

  const clearConcurrencyDebounce = useCallback(() => {
    if (concurrencyTimerRef.current !== null) {
      window.clearTimeout(concurrencyTimerRef.current)
      concurrencyTimerRef.current = null
    }
    concurrencyPendingValRef.current = null
  }, [])

  const applyServiceStatus = useCallback((next: ApiServiceStatus, syncPort = false) => {
    setStatus(next)
    if (syncPort || !portDirtyRef.current) {
      setPortDraft(String(next.port))
      if (syncPort) portDirtyRef.current = false
    }
    concurrencyConfirmedRef.current = next.concurrency
    if (!concurrencyDirtyRef.current && typeof next.concurrency === 'number') {
      setConcurrencyDraft(String(next.concurrency))
    }
  }, [])

  const commitConcurrency = useCallback(
    async (targetValue: number) => {
      clearConcurrencyDebounce()
      const prevConfirmed = concurrencyConfirmedRef.current
      if (prevConfirmed === undefined) return
      if (concurrencyInFlightValRef.current === targetValue) return
      if (concurrencyInFlightValRef.current === null && targetValue === prevConfirmed) {
        concurrencyDirtyRef.current = false
        setConcurrencyDraft(String(prevConfirmed))
        setConcurrencyError('')
        return
      }

      concurrencyAbortRef.current?.abort()
      const controller = new AbortController()
      concurrencyAbortRef.current = controller
      const reqId = ++concurrencyReqIdRef.current
      concurrencyInFlightValRef.current = targetValue
      concurrencyDirtyRef.current = true
      setConcurrencyError('')

      try {
        const next = await api.setServiceConcurrency(targetValue, controller.signal)
        if (controller.signal.aborted || reqId !== concurrencyReqIdRef.current) return
        concurrencyInFlightValRef.current = null
        concurrencyDirtyRef.current = false
        applyServiceStatus(next)
      } catch (err) {
        if (controller.signal.aborted || reqId !== concurrencyReqIdRef.current) return
        concurrencyInFlightValRef.current = null
        concurrencyDirtyRef.current = false
        if (
          err instanceof ApiError &&
          (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'license_required')
        ) {
          return
        }
        const rollback = concurrencyConfirmedRef.current ?? prevConfirmed
        setConcurrencyDraft(String(rollback))
        setConcurrencyError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      } finally {
        if (concurrencyAbortRef.current === controller) {
          concurrencyAbortRef.current = null
        }
      }
    },
    [api, applyServiceStatus, clearConcurrencyDebounce],
  )

  const flushPendingConcurrency = useCallback(() => {
    const pending = concurrencyPendingValRef.current
    clearConcurrencyDebounce()
    if (pending !== null) {
      void commitConcurrency(pending)
    }
  }, [clearConcurrencyDebounce, commitConcurrency])

  const clearFreshSecret = useCallback(() => {
    setFreshKey(null)
    setFreshKeyCopied(false)
    setFreshCopyError('')
    setPendingDiscard(null)
  }, [])

  const forceClosePanel = useCallback(
    (restoreFocus = false) => {
      flushPendingConcurrency()
      clearFreshSecret()
      setOpen(false)
      setPortError('')
      setConcurrencyError('')
      setPanelError('')
      setCopied(false)
      setOfficialError('')
      setOfficialAddrCopied(false)
      setCreateOpen(false)
      setNameDraft('')
      setCreateError('')
      setConfirmDeleteId('')
      portDirtyRef.current = false
      setPortDraft(String(status.port))
      if (concurrencyInFlightValRef.current === null && typeof status.concurrency === 'number') {
        concurrencyDirtyRef.current = false
        setConcurrencyDraft(String(status.concurrency))
      }
      if (restoreFocus) {
        triggerRef.current?.focus()
      }
    },
    [clearFreshSecret, flushPendingConcurrency, status.concurrency, status.port],
  )

  const requestClosePanel = useCallback(
    (restoreFocus = false) => {
      if (freshKey && !freshKeyCopied) {
        setPendingDiscard({ type: 'close', restoreFocus })
        return
      }
      forceClosePanel(restoreFocus)
    },
    [forceClosePanel, freshKey, freshKeyCopied],
  )

  const applyTabChange = useCallback(
    (nextTab: ApiPanelTab) => {
      if (nextTab === tab) return
      if (tab === 'local') {
        flushPendingConcurrency()
      }
      clearFreshSecret()
      setCreateOpen(false)
      setNameDraft('')
      setCreateError('')
      setConfirmDeleteId('')
      setOfficialError('')
      setPanelError('')
      setPortError('')
      setConcurrencyError('')
      setTab(nextTab)
      writeSavedTab(nextTab)
    },
    [clearFreshSecret, flushPendingConcurrency, tab],
  )

  const requestTabChange = useCallback(
    (nextTab: ApiPanelTab) => {
      if (nextTab === tab) return
      if (freshKey && !freshKeyCopied) {
        setPendingDiscard({ type: 'tab', tab: nextTab })
        return
      }
      applyTabChange(nextTab)
    },
    [applyTabChange, freshKey, freshKeyCopied, tab],
  )

  const handleConfirmDiscardFresh = useCallback(() => {
    const action = pendingDiscard
    clearFreshSecret()
    if (!action || action.type === 'dismiss') return
    if (action.type === 'close') {
      forceClosePanel(action.restoreFocus)
      return
    }
    if (action.type === 'tab') {
      applyTabChange(action.tab)
    }
  }, [applyTabChange, clearFreshSecret, forceClosePanel, pendingDiscard])

  // Read initial local service status once on mount so the footer green dot reflects live state.
  useEffect(() => {
    const controller = new AbortController()
    api
      .getService(controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return
        applyServiceStatus(next)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) {
          setUnsupported(true)
        }
      })
    return () => controller.abort()
  }, [api, applyServiceStatus])

  // Close panel (and wipe any in-memory secret) when navigating away from PaipanPage.
  useEffect(() => {
    if (!active && open) {
      forceClosePanel(false)
    }
  }, [active, forceClosePanel, open])

  // Clean up timers and in-flight concurrency updates on unmount.
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      if (officialAddrCopyTimerRef.current !== null) {
        window.clearTimeout(officialAddrCopyTimerRef.current)
      }
      if (concurrencyTimerRef.current !== null) {
        window.clearTimeout(concurrencyTimerRef.current)
      }
      concurrencyAbortRef.current?.abort()
    }
  }, [])

  // Poll GET /api/service every 2s strictly while the panel is open on the Local API tab.
  useEffect(() => {
    if (!open || !active || unsupported || tab !== 'local') return

    let disposed = false
    let activeController: AbortController | null = null

    const poll = () => {
      if (disposed || busyRef.current) return
      activeController?.abort()
      const controller = new AbortController()
      activeController = controller
      api
        .getService(controller.signal)
        .then((next) => {
          if (disposed || controller.signal.aborted || busyRef.current) return
          if (concurrencyInFlightValRef.current !== null || concurrencyPendingValRef.current !== null) {
            setStatus((prev) => ({ ...next, concurrency: prev.concurrency }))
            if (!portDirtyRef.current) {
              setPortDraft(String(next.port))
            }
            return
          }
          applyServiceStatus(next)
        })
        .catch((err: unknown) => {
          if (disposed || controller.signal.aborted) return
          if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) {
            setUnsupported(true)
            setOpen(false)
          }
        })
    }

    poll()
    const timer = window.setInterval(poll, POLL_INTERVAL_MS)
    return () => {
      disposed = true
      window.clearInterval(timer)
      activeController?.abort()
    }
  }, [active, api, applyServiceStatus, open, tab, unsupported])

  const fetchOfficial = useCallback(
    async (mode: 'initial' | 'silent' | 'manual') => {
      // Avoid racing background silent ticks with active mutations or manual refreshes.
      if (mode === 'silent' && (officialMutatingRef.current || officialRefreshingRef.current)) {
        return
      }
      if (mode === 'manual' && officialRefreshingRef.current) {
        return
      }

      officialControllerRef.current?.abort()
      const controller = new AbortController()
      officialControllerRef.current = controller
      const reqId = ++officialReqIdRef.current

      const hasDisplayedKeys = officialLoadedRef.current && !officialBlockRef.current
      const showInitialLoader = mode === 'initial' && !hasDisplayedKeys

      if (showInitialLoader) {
        setOfficialLoading(true)
        setOfficialError('')
      } else if (mode === 'manual') {
        officialRefreshingRef.current = true
        setOfficialRefreshing(true)
        setOfficialError('')
      }

      try {
        const res = await api.getOfficial(controller.signal)
        if (controller.signal.aborted || reqId !== officialReqIdRef.current) return
        if (res.url) setOfficialUrl(res.url)
        setOfficialKeys(Array.isArray(res.keys) ? res.keys : [])
        officialBlockRef.current = ''
        setOfficialBlock('')
        setOfficialBlockMsg('')
        officialLoadedRef.current = true
        setOfficialLoaded(true)
      } catch (err: unknown) {
        if (controller.signal.aborted || reqId !== officialReqIdRef.current) return
        if (err instanceof ApiError && (err.status === 401 || err.code === 'bad_token')) {
          return
        }
        const classified = classifyOfficialError(err)
        if (hasDisplayedKeys) {
          if (mode === 'silent') {
            // Keep existing call counts visible without disrupting focus or showing transient errors.
            return
          }
          if (mode === 'manual') {
            setOfficialError(classified.message)
            return
          }
          if (
            classified.kind === 'sign_in' ||
            classified.kind === 'license' ||
            classified.kind === 'unsupported'
          ) {
            officialBlockRef.current = classified.kind
            setOfficialBlock(classified.kind)
            setOfficialBlockMsg(classified.message)
          }
          return
        }
        if (mode !== 'silent') {
          officialBlockRef.current = classified.kind
          setOfficialBlock(classified.kind)
          setOfficialBlockMsg(classified.message)
          officialLoadedRef.current = true
          setOfficialLoaded(true)
        }
      } finally {
        if (officialControllerRef.current === controller) {
          officialControllerRef.current = null
        }
        if (showInitialLoader && reqId === officialReqIdRef.current) {
          setOfficialLoading(false)
        }
        if (mode === 'manual' && reqId === officialReqIdRef.current) {
          officialRefreshingRef.current = false
          setOfficialRefreshing(false)
        }
      }
    },
    [api],
  )

  // Load Official API keys on open/tab switch, silently refresh every 10s while visible,
  // and refresh immediately whenever the window becomes visible again.
  useEffect(() => {
    if (!open || !active || unsupported || tab !== 'official') return

    void fetchOfficial('initial')

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchOfficial('silent')
      }
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void fetchOfficial('silent')
    }, OFFICIAL_POLL_INTERVAL_MS)

    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      officialControllerRef.current?.abort()
      officialControllerRef.current = null
      officialRefreshingRef.current = false
      setOfficialRefreshing(false)
    }
  }, [active, fetchOfficial, open, tab, unsupported])

  // Focus name input when opening the inline create-key form.
  useEffect(() => {
    if (createOpen) {
      nameInputRef.current?.focus()
    }
  }, [createOpen])

  // Dismiss panel on outside pointer interaction or Escape key (guarding uncopied one-time key).
  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current) return
      if (!rootRef.current.contains(event.target as Node)) {
        requestClosePanel(false)
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (freshKey) {
        if (!freshKeyCopied) {
          setPendingDiscard({ type: 'close', restoreFocus: true })
          return
        }
        forceClosePanel(true)
        return
      }
      if (confirmDeleteId) {
        setConfirmDeleteId('')
        return
      }
      if (createOpen) {
        setCreateOpen(false)
        setCreateError('')
        return
      }
      forceClosePanel(true)
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [confirmDeleteId, createOpen, forceClosePanel, freshKey, freshKeyCopied, open, requestClosePanel])

  const handleToggleButton = () => {
    if (open) {
      requestClosePanel(false)
      return
    }
    setPortError('')
    setConcurrencyError('')
    setPanelError('')
    setCopied(false)
    setOfficialError('')
    setOfficialAddrCopied(false)
    setCreateOpen(false)
    setCreateError('')
    setConfirmDeleteId('')
    clearFreshSecret()
    portDirtyRef.current = false
    setPortDraft(String(status.port))
    if (concurrencyInFlightValRef.current === null && typeof status.concurrency === 'number') {
      concurrencyDirtyRef.current = false
      setConcurrencyDraft(String(status.concurrency))
    }
    setOpen(true)
  }

  // ---------- Local API handlers ----------
  const handleToggleSwitch = async () => {
    if (busyRef.current) return
    setPortError('')
    setPanelError('')
    busyRef.current = true
    setBusy(true)
    try {
      const next = status.running ? await api.stopService() : await api.startService()
      applyServiceStatus(next, true)
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required')) {
        return
      }
      if (err instanceof ApiError && (err.code === 'port_in_use' || err.code === 'invalid_port')) {
        setPortError(err.message)
      } else {
        setPanelError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleApplyPort = async (event: FormEvent) => {
    event.preventDefault()
    if (busyRef.current) return

    setPortError('')
    setPanelError('')

    const trimmed = portDraft.trim()
    if (!/^\d+$/.test(trimmed)) {
      setPortError(STRINGS.apiServicePortInvalid)
      portInputRef.current?.focus()
      return
    }
    const nextPort = Number(trimmed)
    if (!Number.isSafeInteger(nextPort)) {
      setPortError(STRINGS.apiServicePortInvalid)
      portInputRef.current?.focus()
      return
    }

    busyRef.current = true
    setBusy(true)
    try {
      const next = await api.startService(nextPort)
      applyServiceStatus(next, true)
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required')) {
        return
      }
      if (err instanceof ApiError && (err.code === 'port_in_use' || err.code === 'invalid_port')) {
        setPortError(err.message)
        portInputRef.current?.focus()
      } else {
        setPanelError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleCopyLocal = () => {
    if (!status.running || !status.url) return
    setPanelError('')
    void copyText(status.url).then((ok) => {
      if (!ok) {
        setPanelError(STRINGS.apiServiceCopyFailed)
        return
      }
      setCopied(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false)
        copyTimerRef.current = null
      }, COPY_FEEDBACK_MS)
    })
  }

  const handleOpenLocalDocs = async () => {
    if (!status.running || busyRef.current) return
    setPanelError('')
    busyRef.current = true
    setBusy(true)
    try {
      const next = await api.openServiceDocs()
      applyServiceStatus(next)
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required')) {
        return
      }
      setPanelError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const submitConcurrencyDraft = () => {
    const prevConfirmed = concurrencyConfirmedRef.current ?? status.concurrency
    if (prevConfirmed === undefined) return
    const parsed = parsePositiveIntDraft(concurrencyDraft)
    if (parsed === null) {
      clearConcurrencyDebounce()
      concurrencyDirtyRef.current = false
      setConcurrencyDraft(String(prevConfirmed))
      setConcurrencyError(STRINGS.apiServiceConcurrencyInvalid)
      return
    }
    void commitConcurrency(parsed)
  }

  const handleStepConcurrency = (delta: -1 | 1) => {
    const prevConfirmed = concurrencyConfirmedRef.current ?? status.concurrency
    if (prevConfirmed === undefined) return
    const currentVal = parsePositiveIntDraft(concurrencyDraft) ?? prevConfirmed
    const nextVal = Math.max(CONCURRENCY_MIN, Math.min(CONCURRENCY_MAX, currentVal + delta))
    if (nextVal === currentVal && concurrencyPendingValRef.current === null && !concurrencyDirtyRef.current) {
      return
    }
    setConcurrencyError('')
    setConcurrencyDraft(String(nextVal))
    concurrencyDirtyRef.current = true
    concurrencyPendingValRef.current = nextVal
    if (concurrencyTimerRef.current !== null) {
      window.clearTimeout(concurrencyTimerRef.current)
    }
    // Coalesce rapid +/- taps into a single POST with the final value.
    concurrencyTimerRef.current = window.setTimeout(() => {
      concurrencyTimerRef.current = null
      const finalVal = concurrencyPendingValRef.current
      concurrencyPendingValRef.current = null
      if (finalVal !== null) {
        void commitConcurrency(finalVal)
      }
    }, CONCURRENCY_STEP_DEBOUNCE_MS)
  }

  const handleResetConcurrency = () => {
    setConcurrencyError('')
    setConcurrencyDraft(String(CONCURRENCY_DEFAULT))
    void commitConcurrency(CONCURRENCY_DEFAULT)
  }

  // ---------- Official API handlers ----------
  const handleCopyOfficialUrl = () => {
    setOfficialError('')
    void copyText(officialUrl).then((ok) => {
      if (!ok) {
        setOfficialError(STRINGS.officialApiCopyAddrFailed)
        return
      }
      setOfficialAddrCopied(true)
      if (officialAddrCopyTimerRef.current !== null) {
        window.clearTimeout(officialAddrCopyTimerRef.current)
      }
      officialAddrCopyTimerRef.current = window.setTimeout(() => {
        setOfficialAddrCopied(false)
        officialAddrCopyTimerRef.current = null
      }, COPY_FEEDBACK_MS)
    })
  }

  const handleOpenOfficialDocs = async () => {
    if (openingOfficialDocs) return
    setOfficialError('')
    setOpeningOfficialDocs(true)
    try {
      await api.openOfficialDocs()
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.code === 'bad_token')) {
        return
      }
      setOfficialError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setOpeningOfficialDocs(false)
    }
  }

  const handleCreateOfficialKey = async (event: FormEvent) => {
    event.preventDefault()
    if (creatingKey) return

    setCreateError('')
    setOfficialError('')

    const trimmed = nameDraft.trim()
    const charLen = Array.from(trimmed).length
    if (charLen < 1 || charLen > 40) {
      setCreateError(STRINGS.officialApiNameInvalid)
      nameInputRef.current?.focus()
      return
    }

    officialMutatingRef.current = true
    officialControllerRef.current?.abort()
    officialReqIdRef.current += 1
    setCreatingKey(true)
    try {
      const created = await api.createOfficialKey(trimmed)
      officialReqIdRef.current += 1
      setOfficialKeys((prev) => [
        created.record,
        ...prev.filter((item) => item.id !== created.record.id),
      ])
      setCreateOpen(false)
      setNameDraft('')
      setCreateError('')
      setConfirmDeleteId('')
      setFreshKey({ key: created.key, name: created.record.name })
      setFreshKeyCopied(false)
      setFreshCopyError('')
      setPendingDiscard(null)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.code === 'bad_token')) {
        return
      }
      if (err instanceof ApiError && err.code === 'invalid_name') {
        setCreateError(err.message || STRINGS.officialApiNameInvalid)
        nameInputRef.current?.focus()
        return
      }
      if (err instanceof ApiError && err.code === 'api_key_limit') {
        setCreateOpen(false)
        setCreateError('')
        setOfficialError(err.message || STRINGS.officialApiLimitHint)
        officialMutatingRef.current = false
        void fetchOfficial('silent')
        return
      }
      const classified = classifyOfficialError(err)
      if (classified.kind === 'sign_in' || classified.kind === 'license') {
        setCreateOpen(false)
        officialBlockRef.current = classified.kind
        setOfficialBlock(classified.kind)
        setOfficialBlockMsg(classified.message)
        return
      }
      setCreateError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      officialMutatingRef.current = false
      setCreatingKey(false)
    }
  }

  const handleCopyFreshKey = () => {
    if (!freshKey) return
    setFreshCopyError('')
    void copyText(freshKey.key).then((ok) => {
      if (!ok) {
        setFreshCopyError(STRINGS.officialApiCopyKeyFailed)
        return
      }
      setFreshKeyCopied(true)
      setPendingDiscard(null)
    })
  }

  const handleDismissFreshKey = () => {
    if (!freshKey) return
    if (!freshKeyCopied) {
      setPendingDiscard({ type: 'dismiss' })
      return
    }
    clearFreshSecret()
  }

  const handleConfirmDeleteKey = async (id: string) => {
    if (deletingKeyId) return
    officialMutatingRef.current = true
    officialControllerRef.current?.abort()
    officialReqIdRef.current += 1
    setOfficialError('')
    setDeletingKeyId(id)
    try {
      await api.deleteOfficialKey(id)
      officialReqIdRef.current += 1
      setOfficialKeys((prev) => prev.filter((item) => item.id !== id))
      setConfirmDeleteId('')
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.code === 'bad_token')) {
        return
      }
      if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) {
        setOfficialKeys((prev) => prev.filter((item) => item.id !== id))
        setConfirmDeleteId('')
        return
      }
      const classified = classifyOfficialError(err)
      if (classified.kind === 'sign_in' || classified.kind === 'license') {
        setConfirmDeleteId('')
        officialBlockRef.current = classified.kind
        setOfficialBlock(classified.kind)
        setOfficialBlockMsg(classified.message)
        return
      }
      setOfficialError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      officialMutatingRef.current = false
      setDeletingKeyId('')
    }
  }

  if (unsupported) return null

  const dotState: 'running' | 'stopped' | 'error' = status.running
    ? 'running'
    : status.error
      ? 'error'
      : 'stopped'

  const bannerError = panelError || (status.error && status.error !== portError ? status.error : '')
  const trimmedPort = portDraft.trim()
  const applyDisabled =
    busy || trimmedPort === '' || (status.running && trimmedPort === String(status.port))

  const atKeyLimit = officialKeys.length >= MAX_OFFICIAL_KEYS
  const hasConcurrency = typeof status.concurrency === 'number'
  const parsedConcurrency = parsePositiveIntDraft(concurrencyDraft)
  const effectiveConcurrency = parsedConcurrency ?? status.concurrency ?? CONCURRENCY_DEFAULT
  const showResetDefault = hasConcurrency && effectiveConcurrency !== CONCURRENCY_DEFAULT
  const coresCount = typeof status.cores === 'number' && status.cores > 0 ? status.cores : 0
  const overCoresWarning = hasConcurrency && coresCount > 0 && effectiveConcurrency > coresCount
  const concurrencyHintText =
    coresCount > 0
      ? STRINGS.apiServiceConcurrencyHint(coresCount, platform === 'android')
      : STRINGS.apiServiceConcurrencyHintNoCores
  const concurrencyDescribedBy = [
    'qm-api-concurrency-hint',
    overCoresWarning ? 'qm-api-concurrency-warn' : '',
    concurrencyError ? 'qm-api-concurrency-err' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const rootClass = [
    'qm-api',
    status.running ? 'is-on' : '',
    dotState === 'error' ? 'is-error' : '',
    open ? 'is-open' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div ref={rootRef} className={rootClass}>
      <button
        ref={triggerRef}
        type="button"
        className="qm-api-btn"
        aria-expanded={open}
        aria-controls="qm-api-panel"
        aria-haspopup="dialog"
        aria-label={STRINGS.apiServiceBtnAria(dotState)}
        title={dotState === 'error' ? STRINGS.apiServiceBtnErrorTitle(status.error) : undefined}
        onClick={handleToggleButton}
      >
        <i className="qm-api-dot" aria-hidden="true" />
        <span>{STRINGS.apiServiceBtn}</span>
      </button>

      {open && (
        <>
          <div
            className="qm-api-backdrop"
            aria-hidden="true"
            onClick={() => requestClosePanel(false)}
          />
          <div
            id="qm-api-panel"
            className="qm-api-panel"
            role="dialog"
            aria-label={STRINGS.apiServiceTitle}
          >
            <header className="qm-api-head">
              <b>{STRINGS.apiServiceTitle}</b>
              <div className="qm-api-head-acts">
                {tab === 'local' && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={status.running}
                    aria-label={STRINGS.apiServiceToggleAria}
                    className="qm-api-sw"
                    disabled={busy}
                    onClick={() => void handleToggleSwitch()}
                  />
                )}
                <button
                  type="button"
                  className="qm-btn ghost icon qm-api-close-mobile"
                  aria-label={STRINGS.apiServiceClosePanel}
                  onClick={() => requestClosePanel(true)}
                >
                  <Glyph name="close" size={16} />
                </button>
              </div>
            </header>

            <div className="qm-api-tabs" role="tablist" aria-label={STRINGS.apiTabsAria}>
              <button
                id="qm-api-tab-official"
                type="button"
                role="tab"
                aria-selected={tab === 'official'}
                aria-controls="qm-api-tabpanel-official"
                onClick={() => requestTabChange('official')}
              >
                {STRINGS.apiTabOfficial}
              </button>
              <button
                id="qm-api-tab-local"
                type="button"
                role="tab"
                aria-selected={tab === 'local'}
                aria-controls="qm-api-tabpanel-local"
                onClick={() => requestTabChange('local')}
              >
                {STRINGS.apiTabLocal}
              </button>
            </div>

            {tab === 'official' ? (
              <div
                id="qm-api-tabpanel-official"
                className="qm-api-pane"
                role="tabpanel"
                aria-labelledby="qm-api-tab-official"
              >
                <p className="qm-api-desc">{STRINGS.officialApiDesc}</p>

                <div className="qm-api-official-endpoint">
                  <div className="qm-api-addr">
                    <span className="qm-api-addr-text">{officialUrl}</span>
                    <button
                      type="button"
                      className="qm-api-copy-btn"
                      onClick={handleCopyOfficialUrl}
                    >
                      {officialAddrCopied ? STRINGS.apiServiceCopied : STRINGS.apiServiceCopy}
                    </button>
                  </div>
                  <div className="qm-api-row qm-api-official-docs-row">
                    <span>{STRINGS.officialApiSameInterfaceHint}</span>
                    <button
                      type="button"
                      className="qm-api-link"
                      disabled={openingOfficialDocs}
                      onClick={() => void handleOpenOfficialDocs()}
                    >
                      {STRINGS.officialApiOpenDocs}
                    </button>
                  </div>
                </div>

                {officialError && (
                  <div className="qm-api-alert" role="alert">
                    {officialError}
                  </div>
                )}

                {freshKey && (
                  <section className="qm-api-fresh" aria-label={STRINGS.officialApiFreshTitle}>
                    <div className="qm-api-fresh-head">
                      <strong>{STRINGS.officialApiFreshTitle}</strong>
                      <span>{STRINGS.officialApiFreshName(freshKey.name)}</span>
                    </div>
                    <div className="qm-api-fresh-box">
                      <code className="qm-api-fresh-secret" data-field="official-fresh-key">
                        {freshKey.key}
                      </code>
                    </div>
                    {freshCopyError && (
                      <p className="qm-api-port-error" role="alert">
                        {freshCopyError}
                      </p>
                    )}
                    <div className="qm-api-fresh-acts">
                      <button
                        ref={freshCopyBtnRef}
                        type="button"
                        className="qm-api-primary-btn"
                        onClick={handleCopyFreshKey}
                      >
                        {freshKeyCopied
                          ? STRINGS.officialApiFreshCopiedBtn
                          : STRINGS.officialApiFreshCopyBtn}
                      </button>
                      <button
                        type="button"
                        className="qm-api-secondary-btn"
                        onClick={handleDismissFreshKey}
                      >
                        {STRINGS.officialApiFreshCloseBtn}
                      </button>
                    </div>
                    {pendingDiscard && (
                      <div className="qm-api-discard-confirm" role="alert">
                        <p>{STRINGS.officialApiFreshDiscardWarn}</p>
                        <div className="qm-api-inline-acts">
                          <button
                            type="button"
                            className="qm-api-secondary-btn"
                            onClick={() => {
                              setPendingDiscard(null)
                              freshCopyBtnRef.current?.focus()
                            }}
                          >
                            {STRINGS.officialApiFreshBackToCopy}
                          </button>
                          <button
                            type="button"
                            className="qm-api-danger-btn"
                            onClick={handleConfirmDiscardFresh}
                          >
                            {STRINGS.officialApiFreshConfirmDiscard}
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {officialLoading && !officialLoaded ? (
                  <p className="qm-api-loading" role="status">
                    {STRINGS.officialApiLoading}
                  </p>
                ) : officialBlock ? (
                  <div className="qm-api-state" role="alert">
                    <strong>
                      {officialBlock === 'offline'
                        ? STRINGS.officialApiOfflineTitle
                        : officialBlock === 'sign_in'
                          ? STRINGS.officialApiSignInTitle
                          : officialBlock === 'license'
                            ? STRINGS.officialApiLicenseTitle
                            : officialBlock === 'unsupported'
                              ? STRINGS.officialApiUnsupportedTitle
                              : STRINGS.officialApiOfflineTitle}
                    </strong>
                    <p>
                      {officialBlock === 'offline'
                        ? STRINGS.officialApiOfflineDesc
                        : officialBlock === 'sign_in'
                          ? STRINGS.officialApiSignInDesc
                          : officialBlock === 'license'
                            ? STRINGS.officialApiLicenseDesc
                            : officialBlock === 'unsupported'
                              ? STRINGS.officialApiUnsupportedDesc
                              : officialBlockMsg || STRINGS.genericNetworkError}
                    </p>
                    <div className="qm-api-inline-acts">
                      {officialBlock === 'sign_in' && onRequireSignIn && (
                        <button
                          type="button"
                          className="qm-api-primary-btn"
                          onClick={() => {
                            forceClosePanel(false)
                            onRequireSignIn()
                          }}
                        >
                          {STRINGS.officialApiSignInAction}
                        </button>
                      )}
                      {officialBlock === 'license' && onOpenSettings && (
                        <button
                          type="button"
                          className="qm-api-primary-btn"
                          onClick={() => {
                            forceClosePanel(false)
                            onOpenSettings()
                          }}
                        >
                          {STRINGS.officialApiLicenseAction}
                        </button>
                      )}
                      {officialBlock !== 'unsupported' && (
                        <button
                          type="button"
                          className={
                            (officialBlock === 'sign_in' && onRequireSignIn) ||
                            (officialBlock === 'license' && onOpenSettings)
                              ? 'qm-api-secondary-btn'
                              : 'qm-api-primary-btn'
                          }
                          disabled={officialLoading}
                          onClick={() => void fetchOfficial('initial')}
                        >
                          {STRINGS.officialApiRetryAction}
                        </button>
                      )}
                      <button
                        type="button"
                        className="qm-api-secondary-btn"
                        onClick={() => requestTabChange('local')}
                      >
                        {STRINGS.officialApiSwitchLocalAction}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="qm-api-keys-sec">
                      <div className="qm-api-sec-head">
                        <div className="qm-api-sec-title">
                          <span>{STRINGS.officialApiKeysTitle}</span>
                          <span className="qm-api-sec-count">
                            {STRINGS.officialApiKeysCount(officialKeys.length, MAX_OFFICIAL_KEYS)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className={
                            officialRefreshing
                              ? 'qm-api-refresh-btn is-busy'
                              : 'qm-api-refresh-btn'
                          }
                          aria-busy={officialRefreshing || undefined}
                          onClick={() => void fetchOfficial('manual')}
                        >
                          <Glyph name="refresh" size={12} className="qm-api-refresh-icon" />
                          <span>{STRINGS.officialApiRefreshBtn}</span>
                        </button>
                      </div>

                      {officialKeys.length === 0 ? (
                        <p className="qm-api-empty">{STRINGS.officialApiEmpty}</p>
                      ) : (
                        <ul className="qm-api-key-list">
                          {officialKeys.map((item) => {
                            const confirming = confirmDeleteId === item.id
                            const deleting = deletingKeyId === item.id
                            const lastUsedText =
                              item.last_used > 0
                                ? formatBeijingDateTime(item.last_used)
                                : STRINGS.officialApiNeverUsed
                            return (
                              <li key={item.id} className="qm-api-key-item">
                                <div className="qm-api-key-top">
                                  <span className="qm-api-key-name" title={item.name}>
                                    {item.name}
                                  </span>
                                  {!confirming && (
                                    <button
                                      type="button"
                                      className="qm-api-key-del"
                                      disabled={Boolean(deletingKeyId)}
                                      aria-label={`${STRINGS.officialApiDeleteBtn} ${item.name}`}
                                      onClick={() => {
                                        setConfirmDeleteId(item.id)
                                        setCreateOpen(false)
                                        setOfficialError('')
                                      }}
                                    >
                                      {STRINGS.officialApiDeleteBtn}
                                    </button>
                                  )}
                                </div>
                                <div className="qm-api-key-meta">
                                  <code className="qm-api-key-mask">{`qmdj-sk-…${item.tail}`}</code>
                                  <span data-field="official-key-calls">
                                    {STRINGS.officialApiTotalCalls(item.calls)}
                                  </span>
                                  <span data-field="official-key-last-used">
                                    {STRINGS.officialApiLastUsed(lastUsedText)}
                                  </span>
                                </div>

                                {confirming && (
                                  <div className="qm-api-confirm-del" role="alert">
                                    <p>{STRINGS.officialApiDeleteConfirmMsg(item.name)}</p>
                                    <div className="qm-api-inline-acts">
                                      <button
                                        type="button"
                                        className="qm-api-secondary-btn"
                                        disabled={deleting}
                                        onClick={() => setConfirmDeleteId('')}
                                      >
                                        {STRINGS.officialApiCancelBtn}
                                      </button>
                                      <button
                                        type="button"
                                        className="qm-api-danger-btn"
                                        disabled={deleting}
                                        onClick={() => void handleConfirmDeleteKey(item.id)}
                                      >
                                        {deleting
                                          ? STRINGS.officialApiDeleteBusyBtn
                                          : STRINGS.officialApiDeleteConfirmBtn}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>

                    {!freshKey && (
                      <div className="qm-api-create-area">
                        {atKeyLimit ? (
                          <>
                            <button type="button" className="qm-api-create-btn" disabled>
                              {STRINGS.officialApiCreateBtn}
                            </button>
                            <p className="qm-api-limit-hint">{STRINGS.officialApiLimitHint}</p>
                          </>
                        ) : createOpen ? (
                          <form
                            className="qm-api-create-form"
                            onSubmit={(e) => void handleCreateOfficialKey(e)}
                            noValidate
                          >
                            <label htmlFor="qm-official-key-name" className="qm-api-create-label">
                              {STRINGS.officialApiNameLabel}
                            </label>
                            <input
                              ref={nameInputRef}
                              id="qm-official-key-name"
                              type="text"
                              maxLength={40}
                              autoComplete="off"
                              className={
                                createError ? 'qm-api-name-input is-invalid' : 'qm-api-name-input'
                              }
                              placeholder={STRINGS.officialApiNamePlaceholder}
                              value={nameDraft}
                              disabled={creatingKey}
                              aria-invalid={Boolean(createError) || undefined}
                              aria-describedby={createError ? 'qm-official-name-err' : undefined}
                              onChange={(e) => {
                                setNameDraft(e.target.value)
                                if (createError) setCreateError('')
                              }}
                            />
                            {createError && (
                              <p id="qm-official-name-err" className="qm-api-port-error" role="alert">
                                {createError}
                              </p>
                            )}
                            <div className="qm-api-inline-acts">
                              <button
                                type="button"
                                className="qm-api-secondary-btn"
                                disabled={creatingKey}
                                onClick={() => {
                                  setCreateOpen(false)
                                  setNameDraft('')
                                  setCreateError('')
                                }}
                              >
                                {STRINGS.officialApiCancelBtn}
                              </button>
                              <button
                                type="submit"
                                className="qm-api-primary-btn"
                                disabled={creatingKey}
                              >
                                {creatingKey
                                  ? STRINGS.officialApiCreateBusyBtn
                                  : STRINGS.officialApiCreateSubmitBtn}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <button
                            type="button"
                            className="qm-api-create-btn"
                            onClick={() => {
                              setCreateOpen(true)
                              setConfirmDeleteId('')
                              setCreateError('')
                              setOfficialError('')
                            }}
                          >
                            {STRINGS.officialApiCreateBtn}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div
                id="qm-api-tabpanel-local"
                className="qm-api-pane"
                role="tabpanel"
                aria-labelledby="qm-api-tab-local"
              >
                <p className="qm-api-desc">{STRINGS.apiServiceDesc}</p>

                {bannerError && (
                  <div className="qm-api-alert" role="alert">
                    {bannerError}
                  </div>
                )}

                <div className={status.running && status.url ? 'qm-api-addr' : 'qm-api-addr is-off'}>
                  <span className="qm-api-addr-text">
                    {status.running && status.url ? status.url : STRINGS.apiServiceAddrStopped}
                  </span>
                  <button
                    type="button"
                    className="qm-api-copy-btn"
                    disabled={!status.running || !status.url}
                    onClick={handleCopyLocal}
                  >
                    {copied ? STRINGS.apiServiceCopied : STRINGS.apiServiceCopy}
                  </button>
                </div>

                <form className="qm-api-port-block" onSubmit={handleApplyPort} noValidate>
                  <div className="qm-api-row qm-api-port-row">
                    <label htmlFor="qm-api-port">{STRINGS.apiServicePortLabel}</label>
                    <div className="qm-api-port-controls">
                      <input
                        ref={portInputRef}
                        id="qm-api-port"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={5}
                        className={portError ? 'qm-api-port-input is-invalid' : 'qm-api-port-input'}
                        placeholder={STRINGS.apiServicePortPlaceholder}
                        value={portDraft}
                        disabled={busy}
                        aria-invalid={Boolean(portError) || undefined}
                        aria-describedby={portError ? 'qm-api-port-err' : undefined}
                        onChange={(e) => {
                          setPortDraft(e.target.value)
                          portDirtyRef.current = true
                          if (portError) setPortError('')
                          if (panelError) setPanelError('')
                        }}
                      />
                      <button
                        type="submit"
                        className="qm-api-apply-btn"
                        disabled={applyDisabled}
                      >
                        {busy && portDirtyRef.current
                          ? STRINGS.apiServicePortApplying
                          : STRINGS.apiServicePortApply}
                      </button>
                    </div>
                  </div>
                  {portError && (
                    <p id="qm-api-port-err" className="qm-api-port-error" role="alert">
                      {portError}
                    </p>
                  )}
                </form>

                {hasConcurrency && (
                  <div className="qm-api-concurrency-block" data-field="service-concurrency-section">
                    <div className="qm-api-row qm-api-concurrency-row">
                      <div className="qm-api-concurrency-label-group">
                        <label htmlFor="qm-api-concurrency">
                          {STRINGS.apiServiceConcurrencyLabel}
                        </label>
                        <span className="qm-api-unlimited-tag">
                          {STRINGS.apiServiceUnlimitedNote}
                        </span>
                      </div>
                      <div ref={stepperRef} className="qm-api-stepper">
                        <button
                          type="button"
                          className="qm-api-step-btn"
                          aria-label={STRINGS.apiServiceConcurrencyDec}
                          disabled={effectiveConcurrency <= CONCURRENCY_MIN}
                          onClick={() => handleStepConcurrency(-1)}
                        >
                          −
                        </button>
                        <input
                          ref={concurrencyInputRef}
                          id="qm-api-concurrency"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={4}
                          className={
                            concurrencyError
                              ? 'qm-api-concurrency-input is-invalid'
                              : 'qm-api-concurrency-input'
                          }
                          value={concurrencyDraft}
                          aria-invalid={Boolean(concurrencyError) || undefined}
                          aria-describedby={concurrencyDescribedBy || undefined}
                          onChange={(e) => {
                            setConcurrencyDraft(e.target.value)
                            concurrencyDirtyRef.current = true
                            clearConcurrencyDebounce()
                            if (concurrencyError) setConcurrencyError('')
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              submitConcurrencyDraft()
                            }
                          }}
                          onBlur={(e) => {
                            if (stepperRef.current?.contains(e.relatedTarget as Node | null)) return
                            if (concurrencyDirtyRef.current) {
                              submitConcurrencyDraft()
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="qm-api-step-btn"
                          aria-label={STRINGS.apiServiceConcurrencyInc}
                          disabled={effectiveConcurrency >= CONCURRENCY_MAX}
                          onClick={() => handleStepConcurrency(1)}
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div className="qm-api-concurrency-meta">
                      <p id="qm-api-concurrency-hint" className="qm-api-concurrency-hint">
                        {concurrencyHintText}
                      </p>
                      {showResetDefault && (
                        <button
                          type="button"
                          className="qm-api-link qm-api-reset-btn"
                          onClick={handleResetConcurrency}
                        >
                          {STRINGS.apiServiceConcurrencyReset}
                        </button>
                      )}
                    </div>

                    {overCoresWarning && (
                      <p
                        id="qm-api-concurrency-warn"
                        className="qm-api-concurrency-warn"
                        role="status"
                      >
                        {STRINGS.apiServiceConcurrencyOverCores}
                      </p>
                    )}

                    {concurrencyError && (
                      <p id="qm-api-concurrency-err" className="qm-api-port-error" role="alert">
                        {concurrencyError}
                      </p>
                    )}
                  </div>
                )}

                <div className="qm-api-row">
                  <span>{STRINGS.apiServiceCallsLabel}</span>
                  <b className="qm-api-calls" data-field="service-requests">
                    {STRINGS.apiServiceCallsCount(status.requests)}
                  </b>
                </div>

                <div className="qm-api-row qm-api-foot">
                  <span>{STRINGS.apiServiceCloseNote}</span>
                  <button
                    type="button"
                    className="qm-api-link"
                    disabled={!status.running || busy}
                    title={!status.running ? STRINGS.apiServiceOpenDocsDisabledHint : undefined}
                    onClick={() => void handleOpenLocalDocs()}
                  >
                    {STRINGS.apiServiceOpenDocs}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
