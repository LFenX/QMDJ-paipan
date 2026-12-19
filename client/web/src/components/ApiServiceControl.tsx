/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { ApiServiceStatus } from '../api/types'
import { STRINGS } from '../strings'

const DEFAULT_STATUS: ApiServiceStatus = {
  running: false,
  port: 8765,
  url: '',
  requests: 0,
  error: '',
}

const POLL_INTERVAL_MS = 2000
const COPY_FEEDBACK_MS = 1800

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback for WebViews without Clipboard API permission.
    }
  }
  if (typeof document === 'undefined') return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.style.pointerEvents = 'none'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    document.body.removeChild(area)
  }
  return ok
}

export interface ApiServiceControlProps {
  api: ApiClient
  active?: boolean
}

export function ApiServiceControl({ api, active = true }: ApiServiceControlProps) {
  const [status, setStatus] = useState<ApiServiceStatus>(DEFAULT_STATUS)
  const [unsupported, setUnsupported] = useState(false)
  const [open, setOpen] = useState(false)
  const [portDraft, setPortDraft] = useState(String(DEFAULT_STATUS.port))
  const [busy, setBusy] = useState(false)
  const [portError, setPortError] = useState('')
  const [panelError, setPanelError] = useState('')
  const [copied, setCopied] = useState(false)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const portInputRef = useRef<HTMLInputElement | null>(null)
  const busyRef = useRef(false)
  const portDirtyRef = useRef(false)
  const copyTimerRef = useRef<number | null>(null)

  const closePanel = useCallback(
    (restoreFocus = false) => {
      setOpen(false)
      setPortError('')
      setPanelError('')
      setCopied(false)
      portDirtyRef.current = false
      setPortDraft(String(status.port))
      if (restoreFocus) {
        triggerRef.current?.focus()
      }
    },
    [status.port],
  )

  // Read initial status once on mount so the footer status dot reflects live state before opening.
  useEffect(() => {
    const controller = new AbortController()
    api
      .getService(controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return
        setStatus(next)
        if (!portDirtyRef.current) {
          setPortDraft(String(next.port))
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) {
          setUnsupported(true)
        }
      })
    return () => controller.abort()
  }, [api])

  // Close the popover (and stop 2s polling) if the user navigates away from PaipanPage.
  useEffect(() => {
    if (!active && open) {
      closePanel(false)
    }
  }, [active, closePanel, open])

  // Clean up any pending copy feedback timer on unmount.
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  // Poll GET /api/service every 2s strictly while the panel is open, stopping immediately on close.
  useEffect(() => {
    if (!open || !active || unsupported) return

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
          setStatus(next)
          if (!portDirtyRef.current) {
            setPortDraft(String(next.port))
          }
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
  }, [active, api, open, unsupported])

  // Dismiss panel on outside pointer interaction or Escape key.
  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current) return
      if (!rootRef.current.contains(event.target as Node)) {
        closePanel(false)
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closePanel(true)
      }
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [closePanel, open])

  const handleToggleButton = () => {
    if (open) {
      closePanel(false)
      return
    }
    setPortError('')
    setPanelError('')
    setCopied(false)
    portDirtyRef.current = false
    setPortDraft(String(status.port))
    setOpen(true)
  }

  const handleToggleSwitch = async () => {
    if (busyRef.current) return
    setPortError('')
    setPanelError('')
    busyRef.current = true
    setBusy(true)
    try {
      const next = status.running ? await api.stopService() : await api.startService()
      setStatus(next)
      setPortDraft(String(next.port))
      portDirtyRef.current = false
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
      setStatus(next)
      setPortDraft(String(next.port))
      portDirtyRef.current = false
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

  const handleCopy = async () => {
    if (!status.running || !status.url) return
    setPanelError('')
    const ok = await copyText(status.url)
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
  }

  const handleOpenDocs = async () => {
    if (!status.running || busyRef.current) return
    setPanelError('')
    busyRef.current = true
    setBusy(true)
    try {
      const next = await api.openServiceDocs()
      setStatus(next)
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
            onClick={() => closePanel(false)}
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
                <button
                  type="button"
                  role="switch"
                  aria-checked={status.running}
                  aria-label={STRINGS.apiServiceToggleAria}
                  className="qm-api-sw"
                  disabled={busy}
                  onClick={() => void handleToggleSwitch()}
                />
                <button
                  type="button"
                  className="qm-icon-btn qm-api-close-mobile"
                  aria-label={STRINGS.apiServiceClosePanel}
                  onClick={() => closePanel(true)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M5 5l10 10M15 5L5 15" />
                  </svg>
                </button>
              </div>
            </header>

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
                onClick={() => void handleCopy()}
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
                onClick={() => void handleOpenDocs()}
              >
                {STRINGS.apiServiceOpenDocs}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
