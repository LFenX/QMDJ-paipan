/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../api/client'
import { resolvePlatform } from '../api/types'
import type { AppPlatform, Update, UpdateAction } from '../api/types'
import { pad2 } from '../paipan/constants'
import { STRINGS as S } from '../strings'
import { Glyph } from './Glyph'

export type Updates = {
  status: Update | null
  act: (action: UpdateAction) => void
  platform?: AppPlatform
}

const IDLE_POLL_MS = 5000
const BUSY_POLL_MS = 500
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

const busy = (s: Update) => ['checking', 'downloading', 'applying'].includes(s.state)

export function isVerifyingUpdate(s: Update): boolean {
  return s.state === 'downloading' && s.size > 0 && s.done >= s.size
}

export function isActionableUpdate(s: Update | null | undefined): s is Update {
  if (!s) return false
  return (
    s.state === 'available' ||
    s.state === 'downloading' ||
    s.state === 'ready' ||
    s.state === 'applying' ||
    (s.state === 'error' && (s.during === 'download' || s.during === 'apply'))
  )
}

export function formatMegabytes(bytes: number): string {
  return (Math.max(0, bytes) / 1e6).toFixed(1)
}

export function formatCheckedAt(checkedAtMs: number): string {
  const d = new Date(checkedAtMs + BEIJING_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

function errorTitle(s: Update, platform: AppPlatform): string {
  if (s.during === 'check') return S.updatesCheckFailed
  if (s.during === 'apply') {
    return platform === 'android' ? S.updatesApplyFailedAndroid : S.updatesApplyFailed
  }
  return S.updatesDownloadFailed
}

function errorFallbackDetail(s: Update, platform: AppPlatform): string {
  if (s.message) return s.message
  if (s.during === 'apply' && platform === 'android') return S.updatesAndroidPermissionHint
  return S.updatesRetry
}

function phaseKey(s: Update): string {
  if (isVerifyingUpdate(s)) return 'verifying'
  return s.state
}

// Keep screen-reader announcements keyed to phase/version changes so download byte ticks stay quiet.
function statusAnnouncement(s: Update, platform: AppPlatform): string {
  const isAndroid = platform === 'android'
  switch (s.state) {
    case 'dev':
      return S.updatesDev
    case 'idle':
      return S.updatesIdle
    case 'checking':
      return S.updatesChecking
    case 'none':
      return isAndroid ? S.updatesNoneAndroid : S.updatesNone
    case 'available':
      return S.updatesAvailable(s.version)
    case 'downloading':
      return isVerifyingUpdate(s) ? S.updatesVerifying : S.updatesDownloading(s.version)
    case 'ready':
      return `${S.updatesReady(s.version)}，${isAndroid ? S.updatesReadyDescAndroid : S.updatesReadyDesc}`
    case 'applying':
      return isAndroid ? S.updatesApplyingAndroid : S.updatesApplying
    case 'error': {
      const title = errorTitle(s, platform)
      const detail = errorFallbackDetail(s, platform)
      return detail ? `${title}：${detail}` : title
    }
  }
}

function actionFor(
  s: Update,
  platform: AppPlatform,
): { action: UpdateAction; label: string; quiet?: boolean } | null {
  if (s.state === 'available') return { action: 'download', label: S.updatesDownload }
  if (s.state === 'downloading') return { action: 'cancel', label: S.updatesCancel, quiet: true }
  if (s.state === 'ready') {
    return {
      action: 'apply',
      label: platform === 'android' ? S.updatesApplyAndroid : S.updatesApply,
    }
  }
  if (s.state === 'error' && s.during !== 'check') return { action: 'download', label: S.updatesRetry }
  return null
}

function iconFor(s: Update): 'download' | 'check' | 'refresh' {
  if (s.state === 'error') return 'refresh'
  if (s.state === 'ready' || s.state === 'none') return 'check'
  return 'download'
}

// One shared update poller across the app: 5s idle, 500ms while busy, immediate read on window focus.
export function useUpdates(
  api: ApiClient,
  enabled: boolean,
  platform: AppPlatform = 'windows',
): Updates {
  const [status, setStatus] = useState<Update | null>(null)
  const issue = useRef<Updates['act'] | null>(null)

  useEffect(() => {
    if (!enabled) {
      setStatus(null)
      return
    }
    let timer = 0
    let controller: AbortController | undefined
    let sending = false
    let reading = false
    let current: Update | null = null

    async function read(action?: UpdateAction) {
      if (sending) return
      if (!action && reading) return
      window.clearTimeout(timer)
      if (action) {
        controller?.abort()
      }
      controller = new AbortController()
      const { signal } = controller
      sending = Boolean(action)
      reading = !action
      try {
        const result = action ? await api.update(action, signal) : await api.getUpdate(signal)
        if (signal.aborted) return
        current = result
      } catch {
        if (signal.aborted) return
        // Once handed off to the installer, the local server may close before answering.
        if (current && action === 'apply') current = { ...current, state: 'applying' }
      } finally {
        if (!signal.aborted) {
          sending = false
          reading = false
          setStatus(current)
          timer = window.setTimeout(
            () => void read(),
            current && busy(current) ? BUSY_POLL_MS : IDLE_POLL_MS,
          )
        }
      }
    }

    const onWindowFocus = () => {
      if (document.visibilityState === 'hidden') return
      void read()
    }

    issue.current = read
    window.addEventListener('focus', onWindowFocus)
    document.addEventListener('visibilitychange', onWindowFocus)
    void read()

    return () => {
      issue.current = null
      window.clearTimeout(timer)
      controller?.abort()
      window.removeEventListener('focus', onWindowFocus)
      document.removeEventListener('visibilitychange', onWindowFocus)
    }
  }, [api, enabled])

  return { status, act: (action) => issue.current?.(action), platform }
}

function UpdateContent({
  status: s,
  act,
  platform,
}: {
  status: Update
  act: Updates['act']
  platform: AppPlatform
}) {
  const isAndroid = platform === 'android'
  const verifying = isVerifyingUpdate(s)
  const downloading = s.state === 'downloading'
  const knownSize = s.size > 0
  const percentage =
    downloading && !verifying && knownSize
      ? Math.min(100, Math.floor((s.done / s.size) * 100))
      : null
  const readyDesc = isAndroid ? S.updatesReadyDescAndroid : S.updatesReadyDesc
  const applyingDesc = isAndroid ? S.updatesAndroidPermissionHint : S.updatesApplyingDesc(s.version)
  const errDetail = errorFallbackDetail(s, platform)

  return (
    <div className="qm-upd-body">
      {s.state === 'available' && (
        <>
          <b>{S.updatesAvailable(s.version)}</b>
          <small>
            {knownSize && (
              <>
                <span className="qm-upd-nums">{S.updatesApproxSize(formatMegabytes(s.size))}</span>
                {' · '}
              </>
            )}
            <button type="button" className="qm-upd-link" onClick={() => act('notes')}>
              {S.updatesNotes}
            </button>
          </small>
        </>
      )}

      {downloading && !verifying && (
        <>
          <b className="qm-upd-nums">
            {knownSize
              ? `${S.updatesDownloading(s.version)} · ${formatMegabytes(s.done)} / ${formatMegabytes(s.size)} MB`
              : s.done > 0
                ? `${S.updatesDownloading(s.version)} · ${formatMegabytes(s.done)} MB`
                : S.updatesDownloading(s.version)}
          </b>
          <span
            className={percentage === null ? 'qm-upd-bar is-indeterminate' : 'qm-upd-bar'}
            role="progressbar"
            aria-label={S.updatesProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percentage ?? undefined}
          >
            <i style={percentage !== null ? { width: `${percentage}%` } : undefined} />
          </span>
        </>
      )}

      {verifying && (
        <>
          <b>{S.updatesVerifying}</b>
          <span
            className="qm-upd-bar is-indeterminate"
            role="progressbar"
            aria-label={S.updatesVerifying}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i />
          </span>
        </>
      )}

      {s.state === 'ready' && (
        <>
          <b>{S.updatesReady(s.version)}</b>
          <small title={readyDesc}>{readyDesc}</small>
        </>
      )}

      {s.state === 'applying' && (
        <>
          <b>{isAndroid ? S.updatesApplyingAndroid : S.updatesApplying}</b>
          <small title={applyingDesc}>{applyingDesc}</small>
        </>
      )}

      {s.state === 'error' && (
        <>
          <b>{errorTitle(s, platform)}</b>
          <small title={errDetail}>{errDetail}</small>
        </>
      )}

      {s.state === 'dev' && <b>{S.updatesDev}</b>}
      {s.state === 'idle' && <b>{S.updatesIdle}</b>}
      {s.state === 'checking' && <b>{S.updatesChecking}</b>}
      {s.state === 'none' && <b>{isAndroid ? S.updatesNoneAndroid : S.updatesNone}</b>}
    </div>
  )
}

/* Compact update banner embedded inside the TopBar on signed-in pages, replacing the clock. */
export function UpdateBar({ updates }: { updates: Updates }) {
  const s = updates.status
  if (!isActionableUpdate(s)) return null
  const platform = resolvePlatform(updates.platform)
  const btn = actionFor(s, platform)

  return (
    <div
      className="qm-upd"
      data-state={phaseKey(s)}
      role="region"
      aria-label={S.updatesRegionAria}
    >
      <span className="qm-sr-only" role="status" aria-live="polite">
        {statusAnnouncement(s, platform)}
      </span>
      <Glyph name={iconFor(s)} size={16} className="qm-upd-ic" />
      <UpdateContent status={s} act={updates.act} platform={platform} />
      {btn && (
        <button
          type="button"
          className={btn.quiet ? 'qm-upd-btn quiet' : 'qm-upd-btn'}
          onClick={() => updates.act(btn.action)}
        >
          {btn.label}
        </button>
      )}
    </div>
  )
}

/* Login page has no signed-in top bar, so actionable updates sit cleanly below the login box. */
export function UpdateCard({ updates, narrow }: { updates: Updates; narrow: boolean }) {
  const s = updates.status
  if (!isActionableUpdate(s)) return null
  const platform = resolvePlatform(updates.platform)
  const btn = actionFor(s, platform)

  return (
    <aside
      className={narrow ? 'qm-update-wrap is-narrow' : 'qm-update-wrap'}
      aria-label={S.updatesTitle}
    >
      <div className="qm-upd is-card" data-state={phaseKey(s)}>
        <span className="qm-sr-only" role="status" aria-live="polite">
          {statusAnnouncement(s, platform)}
        </span>
        <Glyph name={iconFor(s)} size={16} className="qm-upd-ic" />
        <UpdateContent status={s} act={updates.act} platform={platform} />
        {btn && (
          <button
            type="button"
            className={btn.quiet ? 'qm-upd-btn quiet' : 'qm-upd-btn'}
            onClick={() => updates.act(btn.action)}
          >
            {btn.label}
          </button>
        )}
      </div>
    </aside>
  )
}

export function UpdateSettings({
  updates,
  version,
  platform,
}: {
  updates?: Updates
  version?: string
  platform?: AppPlatform
}) {
  const s = updates?.status
  const resolvedPlatform = resolvePlatform(platform ?? updates?.platform)
  const current = s?.current || version
  const display = current && /^\d/.test(current) ? 'v' + current : current || '–'
  const showAutoMeta = Boolean(s && s.state !== 'dev')
  const checkedLabel =
    s?.checked_at && s.checked_at > 0
      ? S.updatesLastChecked(formatCheckedAt(s.checked_at))
      : S.updatesNeverChecked
  const btn = s ? actionFor(s, resolvedPlatform) : null

  return (
    <section className="qm-settings-section" aria-labelledby="updates-title">
      <h2 className="qm-settings-section-title" id="updates-title">
        {S.updatesTitle}
      </h2>
      <div className="qm-card qm-settings-card">
        <div className="qm-setting-row">
          <div className="qm-setting-copy">
            <div className="qm-update-version">
              <strong>{S.settingsVersionLabel}</strong>
              <span className="qm-mono">{display}</span>
            </div>
            {showAutoMeta && (
              <small className="qm-upd-nums">
                {S.updatesAutoSchedule} · {checkedLabel}
              </small>
            )}
          </div>
          {s && s.state !== 'dev' && (
            <div className="qm-update-links">
              <button type="button" className="qm-update-link" onClick={() => updates?.act('notes')}>
                {S.updatesNotes}
              </button>
              <button
                type="button"
                className="qm-btn small"
                disabled={busy(s)}
                onClick={() => updates?.act('check')}
              >
                {S.updatesCheck}
              </button>
            </div>
          )}
        </div>
        {updates && s && (
          <div className="qm-setting-row">
            <div className="qm-update-line" data-state={phaseKey(s)}>
              <span className="qm-sr-only" role="status" aria-live="polite">
                {statusAnnouncement(s, resolvedPlatform)}
              </span>
              <span className="qm-update-icon" aria-hidden="true">
                <Glyph name={iconFor(s)} size={16} />
              </span>
              <UpdateContent status={s} act={updates.act} platform={resolvedPlatform} />
              {btn && (
                <button
                  type="button"
                  className={btn.quiet ? 'qm-btn small' : 'qm-btn primary small'}
                  onClick={() => updates.act(btn.action)}
                >
                  {btn.label}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
