/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { AdminKey, AdminKeyState, AdminUsage, AdminUsageUser, AppPlatform } from '../api/types'
import { copyText } from '../clipboard'
import { DailyDurationChart } from '../components/DailyDurationChart'
import { Glyph } from '../components/Glyph'
import {
  formatBeijingDateTime,
  formatDuration,
  formatRemainingDays,
} from '../licenseFormat'
import { STRINGS } from '../strings'

type AdminTab = 'keys' | 'usage'
type KeyFilter = 'all' | AdminKeyState
type UsageRangeDays = 7 | 30 | 90
type UserSortKey = 'seconds' | 'total_seconds' | 'active_days' | 'charts' | 'api_calls' | 'last_seen'

const VALIDITY_DAY_OPTIONS = [1, 3, 7, 14, 30, 90, 365, 0] as const
const MAX_DEVICE_OPTIONS = [1, 2, 3, 5, 10, 0] as const
const EXTEND_PRESETS = [7, 30, 90, 365] as const
const USAGE_RANGES: readonly UsageRangeDays[] = [7, 30, 90]

function keyStateLabel(state: AdminKeyState): string {
  switch (state) {
    case 'unused':
      return STRINGS.adminFilterUnused
    case 'active':
      return STRINGS.adminFilterActive
    case 'expired':
      return STRINGS.adminFilterExpired
    case 'revoked':
      return STRINGS.adminFilterRevoked
  }
}

function keyStateTagClass(state: AdminKeyState): string {
  switch (state) {
    case 'active':
      return 'qm-tag is-up'
    case 'unused':
      return 'qm-tag is-accent'
    case 'revoked':
      return 'qm-tag is-down'
    case 'expired':
      return 'qm-tag'
  }
}

function formatDeviceOs(os: string): string {
  const lower = (os || '').toLowerCase()
  if (lower.includes('android')) return STRINGS.adminDeviceOsAndroid
  if (lower.includes('win')) return STRINGS.adminDeviceOsWindows
  return os || '—'
}

export interface AdminPageProps {
  api: ApiClient
  isOwner: boolean
  platform?: AppPlatform
  initialTab?: AdminTab
}

export function AdminPage({ api, isOwner, platform = 'windows', initialTab = 'keys' }: AdminPageProps) {
  const [tab, setTab] = useState<AdminTab>(initialTab)

  // Keys tab state
  const [keys, setKeys] = useState<AdminKey[] | null>(null)
  const [loadingKeys, setLoadingKeys] = useState(false)
  const [keysError, setKeysError] = useState('')
  const [filterState, setFilterState] = useState<KeyFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')

  // Create key form state
  const [newLabel, setNewLabel] = useState('')
  const [newDays, setNewDays] = useState<number>(30)
  const [newMaxDevices, setNewMaxDevices] = useState<number>(2)
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const [highlightedKeyId, setHighlightedKeyId] = useState('')

  // Key row copy & action state
  const [copiedKeyId, setCopiedKeyId] = useState('')
  const [copyErrorKeyId, setCopyErrorKeyId] = useState('')
  const copyTimerRef = useRef<number | null>(null)
  const [expandedKeyId, setExpandedKeyId] = useState<string>('')
  const [extendingKeyId, setExtendingKeyId] = useState<string>('')
  const [extendDaysDraft, setExtendDaysDraft] = useState<string>('30')
  const [extendError, setExtendError] = useState('')
  const [confirmRevokeId, setConfirmRevokeId] = useState<string>('')
  const [confirmRemoveDevice, setConfirmRemoveDevice] = useState<string>('')
  const [busyKeyId, setBusyKeyId] = useState<string>('')

  // Usage tab state
  const [usageDays, setUsageDays] = useState<UsageRangeDays>(30)
  const [usage, setUsage] = useState<AdminUsage | null>(null)
  const [loadingUsage, setLoadingUsage] = useState(false)
  const [usageError, setUsageError] = useState('')
  const [sortBy, setSortBy] = useState<UserSortKey>('seconds')
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')

  const loadKeys = useCallback(
    async (signal?: AbortSignal) => {
      if (!isOwner) return
      setLoadingKeys(true)
      setKeysError('')
      try {
        const res = await api.getAdminKeys(signal)
        if (signal?.aborted) return
        setKeys(Array.isArray(res.keys) ? res.keys : [])
      } catch (err) {
        if (signal?.aborted) return
        if (
          err instanceof ApiError &&
          (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
        ) {
          return
        }
        setKeysError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      } finally {
        if (!signal?.aborted) setLoadingKeys(false)
      }
    },
    [api, isOwner],
  )

  const loadUsage = useCallback(
    async (days: UsageRangeDays, signal?: AbortSignal) => {
      if (!isOwner) return
      setLoadingUsage(true)
      setUsageError('')
      try {
        const res = await api.getAdminUsage(days, signal)
        if (signal?.aborted) return
        setUsage(res)
      } catch (err) {
        if (signal?.aborted) return
        if (
          err instanceof ApiError &&
          (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
        ) {
          return
        }
        setUsageError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      } finally {
        if (!signal?.aborted) setLoadingUsage(false)
      }
    },
    [api, isOwner],
  )

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!isOwner) return
    const controller = new AbortController()
    if (tab === 'keys') {
      void loadKeys(controller.signal)
    } else {
      void loadUsage(usageDays, controller.signal)
    }
    return () => controller.abort()
  }, [isOwner, loadKeys, loadUsage, tab, usageDays])

  const keyCounts = useMemo(() => {
    const counts: Record<KeyFilter, number> = {
      all: 0,
      unused: 0,
      active: 0,
      expired: 0,
      revoked: 0,
    }
    if (!keys) return counts
    counts.all = keys.length
    for (const item of keys) {
      counts[item.state] = (counts[item.state] ?? 0) + 1
    }
    return counts
  }, [keys])

  const filteredKeys = useMemo(() => {
    if (!keys) return []
    const kw = searchQuery.trim().toLowerCase()
    return keys.filter((item) => {
      if (filterState !== 'all' && item.state !== filterState) return false
      if (!kw) return true
      return (
        item.label.toLowerCase().includes(kw) ||
        item.email.toLowerCase().includes(kw) ||
        item.tail.toLowerCase().includes(kw) ||
        (item.code ?? '').toLowerCase().includes(kw)
      )
    })
  }, [filterState, keys, searchQuery])

  const sortedUsers = useMemo<AdminUsageUser[]>(() => {
    if (!usage?.users) return []
    const dir = sortDir === 'desc' ? -1 : 1
    return [...usage.users].sort((a, b) => {
      const diff = (a[sortBy] ?? 0) - (b[sortBy] ?? 0)
      if (diff !== 0) return diff * dir
      return a.email.localeCompare(b.email)
    })
  }, [sortBy, sortDir, usage?.users])

  if (!isOwner) return null

  const replaceKeyRecord = (updated: AdminKey) => {
    setKeys((prev) => (prev ? prev.map((k) => (k.id === updated.id ? updated : k)) : [updated]))
  }

  const handleCreateKey = async (event: FormEvent) => {
    event.preventDefault()
    if (creating) return
    const trimmed = newLabel.trim()
    if (!trimmed || trimmed.length > 40) {
      setCreateError(STRINGS.adminCreateLabelRequired)
      return
    }
    setCreating(true)
    setCreateError('')
    setKeysError('')
    try {
      const res = await api.createAdminKey({
        label: trimmed,
        days: newDays,
        max_devices: newMaxDevices,
      })
      const createdRecord: AdminKey = {
        ...res.record,
        code: res.record.code || res.key,
      }
      setNewLabel('')
      setHighlightedKeyId(createdRecord.id)
      if (filterState !== 'all' && filterState !== 'unused') {
        setFilterState('all')
      }
      if (searchQuery) {
        setSearchQuery('')
      }
      setKeys((prev) => [createdRecord, ...(prev ?? []).filter((k) => k.id !== createdRecord.id)])
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
      ) {
        return
      }
      setCreateError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setCreating(false)
    }
  }

  const handleCopyKey = (id: string, code: string) => {
    setCopyErrorKeyId((prev) => (prev === id ? '' : prev))
    void copyText(code).then((ok) => {
      if (!ok) {
        setCopiedKeyId((prev) => (prev === id ? '' : prev))
        setCopyErrorKeyId(id)
        return
      }
      setCopyErrorKeyId((prev) => (prev === id ? '' : prev))
      setCopiedKeyId(id)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKeyId((prev) => (prev === id ? '' : prev))
        copyTimerRef.current = null
      }, 1800)
    })
  }

  const handleExtendSubmit = async (id: string) => {
    if (busyKeyId) return
    const trimmed = extendDaysDraft.trim()
    if (!/^\d+$/.test(trimmed)) {
      setExtendError(STRINGS.adminKeyExtendInvalid)
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
      setExtendError(STRINGS.adminKeyExtendInvalid)
      return
    }
    setBusyKeyId(id)
    setExtendError('')
    setKeysError('')
    try {
      const updated = await api.updateAdminKey(id, { action: 'extend', days: parsed })
      replaceKeyRecord(updated)
      setExtendingKeyId('')
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
      ) {
        return
      }
      setExtendError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setBusyKeyId('')
    }
  }

  const handleRevoke = async (id: string) => {
    if (busyKeyId) return
    if (confirmRevokeId !== id) {
      setConfirmRevokeId(id)
      setConfirmRemoveDevice('')
      return
    }
    setBusyKeyId(id)
    setKeysError('')
    try {
      const updated = await api.updateAdminKey(id, { action: 'revoke' })
      replaceKeyRecord(updated)
      setConfirmRevokeId('')
      if (extendingKeyId === id) setExtendingKeyId('')
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
      ) {
        return
      }
      setKeysError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setBusyKeyId('')
    }
  }

  const handleRestore = async (id: string) => {
    if (busyKeyId) return
    setBusyKeyId(id)
    setKeysError('')
    try {
      const updated = await api.updateAdminKey(id, { action: 'restore' })
      replaceKeyRecord(updated)
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
      ) {
        return
      }
      setKeysError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setBusyKeyId('')
    }
  }

  const handleRemoveDevice = async (keyId: string, deviceId: string) => {
    if (busyKeyId) return
    const token = `${keyId}::${deviceId}`
    if (confirmRemoveDevice !== token) {
      setConfirmRemoveDevice(token)
      setConfirmRevokeId('')
      return
    }
    setBusyKeyId(token)
    setKeysError('')
    try {
      const updated = await api.removeAdminKeyDevice(keyId, deviceId)
      replaceKeyRecord(updated)
      setConfirmRemoveDevice('')
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'bad_token' || err.code === 'sign_in_required' || err.code === 'owner_required')
      ) {
        return
      }
      setKeysError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setBusyKeyId('')
    }
  }

  const handleSortClick = (field: UserSortKey) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(field)
      setSortDir('desc')
    }
  }

  const sortOptions: ReadonlyArray<{ key: UserSortKey; label: string }> = [
    { key: 'seconds', label: STRINGS.adminUsageSortPeriod },
    { key: 'total_seconds', label: STRINGS.adminUsageSortTotal },
    { key: 'active_days', label: STRINGS.adminUsageSortDays },
    { key: 'charts', label: STRINGS.adminUsageSortCharts },
    { key: 'api_calls', label: STRINGS.adminUsageSortApi },
    { key: 'last_seen', label: STRINGS.adminUsageSortLastSeen },
  ]

  return (
    <section className="qm-page qm-admin-page" aria-labelledby="admin-page-title">
      <div className="qm-admin-head">
        <div>
          <h1 id="admin-page-title" className="qm-title">
            {STRINGS.adminPageTitle}
          </h1>
          <p className="qm-lead">{STRINGS.adminPageLead}</p>
        </div>

        <div className="qm-admin-head-controls">
          <div className="qm-admin-tabs" role="tablist" aria-label={STRINGS.adminTabsAria}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'keys'}
              onClick={() => setTab('keys')}
            >
              {STRINGS.adminTabKeys}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'usage'}
              onClick={() => setTab('usage')}
            >
              {STRINGS.adminTabUsage}
            </button>
          </div>

          <button
            type="button"
            className="qm-btn"
            disabled={tab === 'keys' ? loadingKeys : loadingUsage}
            onClick={() => {
              if (tab === 'keys') void loadKeys()
              else void loadUsage(usageDays)
            }}
          >
            <Glyph name="refresh" size={14} />
            <span>
              {(tab === 'keys' ? loadingKeys : loadingUsage)
                ? STRINGS.adminRefreshingBtn
                : STRINGS.adminRefreshBtn}
            </span>
          </button>
        </div>
      </div>

      {tab === 'keys' && (
        <div className="qm-admin-section-stack">
          <div className="qm-card qm-admin-card">
            <h2 className="qm-h2">{STRINGS.adminCreateTitle}</h2>
            <form className="qm-admin-create-form" onSubmit={handleCreateKey} noValidate>
              <div className="qm-auth-field qm-admin-label-field">
                <label htmlFor="qm-admin-new-label">{STRINGS.adminCreateLabelField}</label>
                <input
                  id="qm-admin-new-label"
                  type="text"
                  className={createError ? 'qm-input is-invalid' : 'qm-input'}
                  maxLength={40}
                  placeholder={STRINGS.adminCreateLabelPlaceholder}
                  value={newLabel}
                  disabled={creating}
                  aria-invalid={createError ? 'true' : undefined}
                  aria-describedby={createError ? 'qm-admin-new-label-err' : undefined}
                  onChange={(e) => {
                    setNewLabel(e.target.value)
                    if (createError) setCreateError('')
                  }}
                />
                {createError && (
                  <p id="qm-admin-new-label-err" className="qm-field-error" role="alert">
                    {createError}
                  </p>
                )}
              </div>

              <div className="qm-admin-option-groups">
                <div className="qm-admin-option-group">
                  <span className="qm-admin-option-label" id="qm-admin-days-label">
                    {STRINGS.adminCreateDaysField}
                  </span>
                  <div className="qm-admin-pills" role="radiogroup" aria-labelledby="qm-admin-days-label">
                    {VALIDITY_DAY_OPTIONS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        role="radio"
                        aria-checked={newDays === d}
                        className={newDays === d ? 'qm-pill is-active' : 'qm-pill'}
                        disabled={creating}
                        onClick={() => setNewDays(d)}
                      >
                        {STRINGS.adminDaysOption(d)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="qm-admin-option-group">
                  <span className="qm-admin-option-label" id="qm-admin-devices-label">
                    {STRINGS.adminCreateDevicesField}
                  </span>
                  <div className="qm-admin-pills" role="radiogroup" aria-labelledby="qm-admin-devices-label">
                    {MAX_DEVICE_OPTIONS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={newMaxDevices === c}
                        className={newMaxDevices === c ? 'qm-pill is-active' : 'qm-pill'}
                        disabled={creating}
                        onClick={() => setNewMaxDevices(c)}
                      >
                        {STRINGS.adminDevicesOption(c)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="qm-admin-create-foot">
                <button
                  type="submit"
                  className="qm-btn primary qm-admin-create-submit"
                  disabled={creating || !newLabel.trim()}
                >
                  {creating ? STRINGS.adminCreatingBtn : STRINGS.adminCreateBtn}
                </button>
              </div>
            </form>
          </div>

          <div className="qm-card qm-admin-card">
            <div className="qm-admin-toolbar">
              <div className="qm-admin-filters" role="group" aria-label={STRINGS.adminKeysListTitle}>
                {(
                  [
                    ['all', STRINGS.adminFilterAll],
                    ['active', STRINGS.adminFilterActive],
                    ['unused', STRINGS.adminFilterUnused],
                    ['expired', STRINGS.adminFilterExpired],
                    ['revoked', STRINGS.adminFilterRevoked],
                  ] as const
                ).map(([stateKey, label]) => (
                  <button
                    key={stateKey}
                    type="button"
                    className={filterState === stateKey ? 'qm-pill is-active' : 'qm-pill'}
                    aria-pressed={filterState === stateKey}
                    onClick={() => setFilterState(stateKey)}
                  >
                    <span>{label}</span>
                    <small>{keyCounts[stateKey]}</small>
                  </button>
                ))}
              </div>

              <div className="qm-admin-search">
                <Glyph name="search" size={14} className="qm-admin-search-icon" />
                <input
                  type="search"
                  className="qm-input"
                  aria-label={STRINGS.adminSearchAria}
                  placeholder={STRINGS.adminSearchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {keysError && (
              <p className="qm-note" data-tone="down" role="alert">
                <span>{keysError}</span>
              </p>
            )}

            {keys === null ? (
              <p className="qm-muted">{STRINGS.adminLoading}</p>
            ) : keys.length === 0 ? (
              <p className="qm-muted">{STRINGS.adminNoKeys}</p>
            ) : filteredKeys.length === 0 ? (
              <p className="qm-muted">{STRINGS.adminNoMatchingKeys}</p>
            ) : (
              <ul className="qm-admin-keys">
                {filteredKeys.map((item) => {
                  const isExpanded = expandedKeyId === item.id
                  const isExtending = extendingKeyId === item.id
                  const isConfirmingRevoke = confirmRevokeId === item.id
                  const isKeyBusy = busyKeyId === item.id
                  const isHighlighted = highlightedKeyId === item.id
                  const fullCode = (item.code ?? '').trim()
                  const isCopied = copiedKeyId === item.id
                  const hasCopyError = copyErrorKeyId === item.id
                  const canExtend = item.state !== 'revoked' && (item.days !== 0 || item.expires_at !== 0)

                  return (
                    <li
                      key={item.id}
                      className={isHighlighted ? 'qm-admin-key-item is-fresh' : 'qm-admin-key-item'}
                      data-state={item.state}
                      data-fresh={isHighlighted ? 'true' : undefined}
                    >
                      <div className="qm-admin-key-main">
                        <div className="qm-admin-key-head">
                          <span className={keyStateTagClass(item.state)}>{keyStateLabel(item.state)}</span>
                          {isHighlighted && (
                            <span className="qm-tag is-up">{STRINGS.adminKeyFreshBadge}</span>
                          )}
                          <strong className="qm-admin-key-label">{item.label}</strong>
                        </div>

                        {fullCode ? (
                          <div className="qm-admin-key-code-block">
                            <div className="qm-admin-key-code-row">
                              <code className="qm-admin-key-code" data-field="admin-key-code">
                                {fullCode}
                              </code>
                              <button
                                type="button"
                                className="qm-btn small qm-admin-key-copy"
                                onClick={() => handleCopyKey(item.id, fullCode)}
                              >
                                <Glyph name={isCopied ? 'check' : 'copy'} size={13} />
                                <span>{isCopied ? STRINGS.apiServiceCopied : STRINGS.apiServiceCopy}</span>
                              </button>
                            </div>
                            {hasCopyError && (
                              <p className="qm-field-error qm-admin-key-copy-error" role="alert">
                                {STRINGS.adminKeyCopyFailed}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="qm-admin-key-code-row is-legacy">
                            <code className="qm-admin-key-legacy-tail" data-field="admin-key-legacy-tail">
                              {`…${item.tail}`}
                            </code>
                            <span className="qm-admin-key-legacy-note">{STRINGS.adminKeyLegacyNoCode}</span>
                          </div>
                        )}

                        <div className="qm-admin-key-meta">
                          <span className="qm-admin-key-user">
                            {item.email ? item.email : STRINGS.adminKeyUnbound}
                          </span>
                          <span>
                            {item.state === 'unused'
                              ? STRINGS.adminKeyUnusedValidity(item.days)
                              : item.expires_at === 0
                                ? STRINGS.settingsLicenseNeverExpires
                                : `${STRINGS.adminKeyExpiresAt(formatBeijingDateTime(item.expires_at))}（${formatRemainingDays(item.expires_at)}）`}
                          </span>
                          <span>{STRINGS.adminKeyDevicesSummary(item.devices.length, item.max_devices)}</span>
                          <span>{STRINGS.adminKeyCreatedAt(formatBeijingDateTime(item.created_at))}</span>
                        </div>
                      </div>

                      <div className="qm-admin-key-actions">
                        <button
                          type="button"
                          className="qm-btn small ghost"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedKeyId(isExpanded ? '' : item.id)}
                        >
                          {isExpanded
                            ? STRINGS.adminKeyBtnCollapseDevices
                            : STRINGS.adminKeyBtnDevices(item.devices.length)}
                        </button>

                        {canExtend && (
                          <button
                            type="button"
                            className="qm-btn small"
                            disabled={Boolean(busyKeyId)}
                            aria-expanded={isExtending}
                            onClick={() => {
                              setConfirmRevokeId('')
                              setExtendError('')
                              if (isExtending) {
                                setExtendingKeyId('')
                              } else {
                                setExtendingKeyId(item.id)
                                setExtendDaysDraft('30')
                              }
                            }}
                          >
                            {STRINGS.adminKeyBtnExtend}
                          </button>
                        )}

                        {item.state === 'revoked' ? (
                          <button
                            type="button"
                            className="qm-btn small"
                            disabled={Boolean(busyKeyId)}
                            onClick={() => void handleRestore(item.id)}
                          >
                            {STRINGS.adminKeyBtnRestore}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={isConfirmingRevoke ? 'qm-btn small primary qm-btn-danger-solid' : 'qm-btn small danger'}
                              disabled={Boolean(busyKeyId) && !isKeyBusy}
                              onClick={() => void handleRevoke(item.id)}
                            >
                              {isConfirmingRevoke ? STRINGS.adminKeyBtnRevokeConfirm : STRINGS.adminKeyBtnRevoke}
                            </button>
                            {isConfirmingRevoke && (
                              <button
                                type="button"
                                className="qm-btn small ghost"
                                onClick={() => setConfirmRevokeId('')}
                              >
                                {STRINGS.adminKeyBtnCancel}
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {isExtending && (
                        <div className="qm-admin-extend-box">
                          <div className="qm-admin-extend-row">
                            <span className="qm-admin-option-label">{STRINGS.adminKeyExtendDaysLabel}</span>
                            <div className="qm-admin-pills">
                              {EXTEND_PRESETS.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  className={
                                    extendDaysDraft === String(preset) ? 'qm-pill is-active' : 'qm-pill'
                                  }
                                  onClick={() => {
                                    setExtendDaysDraft(String(preset))
                                    setExtendError('')
                                  }}
                                >
                                  +{preset} 天
                                </button>
                              ))}
                            </div>
                            <input
                              type="text"
                              inputMode="numeric"
                              className="qm-input qm-admin-extend-input"
                              aria-label={STRINGS.adminKeyExtendDaysLabel}
                              value={extendDaysDraft}
                              onChange={(e) => {
                                setExtendDaysDraft(e.target.value)
                                if (extendError) setExtendError('')
                              }}
                            />
                            <button
                              type="button"
                              className="qm-btn small primary"
                              disabled={Boolean(busyKeyId)}
                              onClick={() => void handleExtendSubmit(item.id)}
                            >
                              {STRINGS.adminKeyExtendConfirm}
                            </button>
                            <button
                              type="button"
                              className="qm-btn small ghost"
                              onClick={() => {
                                setExtendingKeyId('')
                                setExtendError('')
                              }}
                            >
                              {STRINGS.adminKeyBtnCancel}
                            </button>
                          </div>
                          {extendError && (
                            <p className="qm-field-error" role="alert">
                              {extendError}
                            </p>
                          )}
                        </div>
                      )}

                      {isExpanded && (
                        <ul className="qm-admin-devices">
                          {item.devices.length === 0 ? (
                            <li className="qm-admin-device-empty">{STRINGS.adminDeviceNoDevices}</li>
                          ) : (
                            item.devices.map((dev) => {
                              const devToken = `${item.id}::${dev.id}`
                              const isConfirmingRemove = confirmRemoveDevice === devToken
                              return (
                                <li key={dev.id} className="qm-admin-device-row">
                                  <div className="qm-admin-device-info">
                                    <div className="qm-admin-device-title">
                                      <strong>{dev.name}</strong>
                                      <span className="qm-tag">{formatDeviceOs(dev.os)}</span>
                                      {dev.version && <span className="qm-tag qm-mono">v{dev.version}</span>}
                                    </div>
                                    <small>
                                      {STRINGS.adminDeviceFirstSeen(formatBeijingDateTime(dev.first_seen))} ·{' '}
                                      {STRINGS.adminDeviceLastSeen(formatBeijingDateTime(dev.last_seen))}
                                    </small>
                                  </div>
                                  <div className="qm-admin-device-acts">
                                    <button
                                      type="button"
                                      className={
                                        isConfirmingRemove
                                          ? 'qm-btn small primary qm-btn-danger-solid'
                                          : 'qm-btn small danger'
                                      }
                                      disabled={Boolean(busyKeyId)}
                                      onClick={() => void handleRemoveDevice(item.id, dev.id)}
                                    >
                                      {isConfirmingRemove
                                        ? STRINGS.adminDeviceRemoveConfirm
                                        : STRINGS.adminDeviceRemoveBtn}
                                    </button>
                                    {isConfirmingRemove && (
                                      <button
                                        type="button"
                                        className="qm-btn small ghost"
                                        onClick={() => setConfirmRemoveDevice('')}
                                      >
                                        {STRINGS.adminKeyBtnCancel}
                                      </button>
                                    )}
                                  </div>
                                </li>
                              )
                            })
                          )}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === 'usage' && (
        <div className="qm-admin-section-stack">
          <div className="qm-admin-usage-bar">
            <div className="qm-admin-pills" role="group" aria-label={STRINGS.adminUsageRangeAria}>
              {USAGE_RANGES.map((daysOpt) => (
                <button
                  key={daysOpt}
                  type="button"
                  className={usageDays === daysOpt ? 'qm-pill is-active' : 'qm-pill'}
                  aria-pressed={usageDays === daysOpt}
                  onClick={() => setUsageDays(daysOpt)}
                >
                  {STRINGS.adminUsageRangeOption(daysOpt)}
                </button>
              ))}
            </div>
            <div className="qm-admin-usage-meta">
              {usage && (
                <span className="qm-admin-usage-period">
                  {STRINGS.adminUsagePeriod(usage.from, usage.to)}
                </span>
              )}
              <span className="qm-admin-usage-hint">{STRINGS.adminUsageUploadHint}</span>
            </div>
          </div>

          {usageError && (
            <p className="qm-note" data-tone="down" role="alert">
              <span>{usageError}</span>
            </p>
          )}

          {!usage ? (
            <div className="qm-card qm-admin-card">
              <p className="qm-muted">{STRINGS.adminLoading}</p>
            </div>
          ) : (
            <>
              <div className="qm-admin-kpis">
                <div className="qm-card qm-kpi-card">
                  <span>{STRINGS.adminUsageKpiUsers}</span>
                  <strong>{usage.total.users}</strong>
                </div>
                <div className="qm-card qm-kpi-card">
                  <span>{STRINGS.adminUsageKpiActiveUsers}</span>
                  <strong>{usage.total.active_users}</strong>
                </div>
                <div className="qm-card qm-kpi-card">
                  <span>{STRINGS.adminUsageKpiDuration}</span>
                  <strong>{formatDuration(usage.total.seconds)}</strong>
                </div>
                <div className="qm-card qm-kpi-card">
                  <span>{STRINGS.adminUsageKpiCharts}</span>
                  <strong>{usage.total.charts.toLocaleString()}</strong>
                </div>
                <div className="qm-card qm-kpi-card">
                  <span>{STRINGS.adminUsageKpiApiCalls}</span>
                  <strong>{usage.total.api_calls.toLocaleString()}</strong>
                </div>
              </div>

              <div className="qm-card qm-admin-card">
                <h2 className="qm-h2">{STRINGS.adminUsageChartTitle}</h2>
                <DailyDurationChart days={usage.days} platform={platform} />
              </div>

              <div className="qm-card qm-admin-card">
                <div className="qm-admin-users-bar">
                  <h2 className="qm-h2">{STRINGS.adminUsageUsersTitle}</h2>
                  <div className="qm-admin-sort-group" role="group" aria-label={STRINGS.adminUsageSortLabel}>
                    {sortOptions.map((opt) => {
                      const active = sortBy === opt.key
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          className={active ? 'qm-pill is-active' : 'qm-pill'}
                          aria-pressed={active}
                          onClick={() => handleSortClick(opt.key)}
                        >
                          <span>{opt.label}</span>
                          {active && <span aria-hidden="true">{sortDir === 'desc' ? '↓' : '↑'}</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {sortedUsers.length === 0 ? (
                  <p className="qm-muted">{STRINGS.adminUsageUsersEmpty}</p>
                ) : (
                  <div className="qm-admin-users-wrap">
                    <div className="qm-admin-users-head" aria-hidden="true">
                      <span>{STRINGS.adminUsageColUser}</span>
                      <span>{STRINGS.adminUsageSortPeriod}</span>
                      <span>{STRINGS.adminUsageSortTotal}</span>
                      <span>{STRINGS.adminUsageSortDays}</span>
                      <span>{STRINGS.adminUsageSortCharts}</span>
                      <span>{STRINGS.adminUsageSortApi}</span>
                      <span>{STRINGS.adminUsageColDevices}</span>
                      <span>{STRINGS.adminUsageSortLastSeen}</span>
                    </div>
                    <ul className="qm-admin-users">
                      {sortedUsers.map((user) => (
                        <li
                          key={`${user.email}-${user.key_id}`}
                          className={user.owner ? 'qm-admin-user-row is-owner' : 'qm-admin-user-row'}
                        >
                          <div className="qm-admin-user-id">
                            <strong>{user.email}</strong>
                            <div className="qm-admin-user-sub">
                              {user.label && <span>{user.label}</span>}
                              {user.owner && (
                                <span className="qm-tag is-accent">{STRINGS.adminUsageOwnerNote}</span>
                              )}
                            </div>
                          </div>

                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageSortPeriod}>
                            <span>{formatDuration(user.seconds)}</span>
                          </div>
                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageSortTotal}>
                            <span>{formatDuration(user.total_seconds)}</span>
                          </div>
                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageSortDays}>
                            <span>{STRINGS.adminUsageDaysUnit(user.active_days)}</span>
                          </div>
                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageSortCharts}>
                            <span>{STRINGS.adminUsageTimesUnit(user.charts)}</span>
                          </div>
                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageSortApi}>
                            <span>{STRINGS.adminUsageTimesUnit(user.api_calls)}</span>
                          </div>
                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageColDevices}>
                            <span>{STRINGS.adminUsageDevicesUnit(user.devices)}</span>
                          </div>
                          <div className="qm-admin-user-metric" data-label={STRINGS.adminUsageSortLastSeen}>
                            <span>{formatBeijingDateTime(user.last_seen)}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
