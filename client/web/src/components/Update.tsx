/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../api/client'
import type { Update, UpdateAction } from '../api/types'
import { STRINGS as S } from '../strings'
import { Glyph } from './Glyph'

export type Updates = {
  status: Update | null
  act: (action: UpdateAction) => void
}

const busy = (s: Update) => ['checking', 'downloading', 'applying'].includes(s.state)

// 登录和排盘页共用一条轮询。切换页面、更新进度都不能重置正在输入的内容。
export function useUpdates(api: ApiClient, enabled: boolean): Updates {
  const [status, setStatus] = useState<Update | null>(null)
  const issue = useRef<Updates['act'] | null>(null)
  useEffect(() => {
    if (!enabled) {
      setStatus(null)
      return
    }
    let timer: number
    let controller: AbortController | undefined
    let sending = false
    let current: Update | null = null
    async function read(action?: UpdateAction) {
      if (sending) return
      window.clearTimeout(timer)
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      sending = !!action
      try {
        const result = action ? await api.update(action, signal) : await api.getUpdate(signal)
        if (signal.aborted) return
        current = result
      } catch {
        if (signal.aborted) return
        // 窗口移交给安装程序后，本机接口可能先于最后一次响应关闭。
        if (current && action === 'apply') current = { ...current, state: 'applying' }
      } finally {
        if (!signal.aborted) {
          sending = false
          setStatus(current)
          timer = window.setTimeout(() => void read(), current && busy(current) ? 500 : 60000)
        }
      }
    }
    issue.current = read
    void read()
    return () => {
      issue.current = null
      window.clearTimeout(timer)
      controller?.abort()
    }
  }, [api, enabled])
  return { status, act: (action) => issue.current?.(action) }
}

function label(s: Update) {
  switch (s.state) {
    case 'dev':
      return S.updatesDev
    case 'idle':
      return S.updatesIdle
    case 'checking':
      return S.updatesChecking
    case 'none':
      return S.updatesNone
    case 'available':
      return S.updatesAvailable(s.version)
    case 'downloading':
      return s.size > 0 && s.done >= s.size ? S.updatesVerifying : S.updatesDownloading(s.version)
    case 'ready':
      return S.updatesReady(s.version)
    case 'applying':
      return S.updatesApplying
    case 'error':
      return s.during === 'check'
        ? S.updatesCheckFailed
        : s.during === 'apply'
          ? S.updatesApplyFailed
          : S.updatesDownloadFailed
  }
}

function actionFor(s: Update): [UpdateAction, string] | null {
  if (s.state === 'available') return ['download', S.updatesDownload]
  if (s.state === 'downloading') return ['cancel', S.updatesCancel]
  if (s.state === 'ready') return ['apply', S.updatesApply]
  if (s.state === 'error' && s.during !== 'check') return ['download', S.updatesRetry]
  return null
}

function UpdateLine({ status: s, act }: Updates) {
  if (!s) return null
  const download = s.state === 'downloading'
  const percentage = download && s.size > 0 ? Math.min(100, Math.floor((s.done / s.size) * 100)) : null
  const action = actionFor(s)
  return (
    <div className="qm-update-line" data-state={s.state}>
      <span className="qm-update-icon">
        <Glyph name={s.state === 'ready' || s.state === 'none' ? 'check' : 'refresh'} size={18} />
      </span>
      <div className="qm-update-copy">
        <div className="qm-update-label" role="status">
          <strong>{label(s)}</strong>
          {percentage !== null && <span className="qm-mono">{percentage}%</span>}
        </div>
        {download && <progress aria-label={S.updatesProgress} max={100} value={percentage ?? undefined} />}
        {s.message && <small>{s.message}</small>}
      </div>
      {action && (
        <button
          type="button"
          className={download ? 'qm-btn small' : 'qm-btn primary small'}
          onClick={() => act(action[0])}
        >
          {action[1]}
        </button>
      )}
    </div>
  )
}

export function UpdateCard({ updates, narrow }: { updates: Updates; narrow: boolean }) {
  const { status: s } = updates
  if (!s || (!actionFor(s) && s.state !== 'applying')) return null
  return (
    <aside className={'qm-update-wrap' + (narrow ? ' is-narrow' : '')} aria-label={S.updatesTitle}>
      <div className="qm-card qm-update-card">
        <UpdateLine {...updates} />
      </div>
    </aside>
  )
}

export function UpdateSettings({ updates, version }: { updates?: Updates; version?: string }) {
  const s = updates?.status
  const current = s?.current || version
  const display = current && /^\d/.test(current) ? 'v' + current : current || '–'
  return (
    <section className="qm-settings-section" aria-labelledby="updates-title">
      <h2 className="qm-settings-section-title" id="updates-title">
        {S.updatesTitle}
      </h2>
      <div className="qm-card qm-settings-card">
        <div className="qm-setting-row">
          <div className="qm-update-version">
            <strong>{S.settingsVersionLabel}</strong>
            <span className="qm-mono">{display}</span>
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
            <UpdateLine {...updates} />
          </div>
        )}
      </div>
    </section>
  )
}
