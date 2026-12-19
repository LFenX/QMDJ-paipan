/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { License } from '../api/types'
import { Glyph } from '../components/Glyph'
import {
  formatBeijingDateTime,
  formatLicenseKey,
} from '../licenseFormat'
import { STRINGS } from '../strings'

export interface ActivationPageProps {
  api: ApiClient
  license: License
  onLicenseUpdated: (license: License) => void
}

function resolveHeading(state: License['state']): string {
  switch (state) {
    case 'expired':
      return STRINGS.licensePageTitleExpired
    case 'revoked':
      return STRINGS.licensePageTitleRevoked
    case 'stale':
      return STRINGS.licensePageTitleStale
    default:
      return STRINGS.licensePageTitle
  }
}

function resolveReason(state: License['state']): string {
  switch (state) {
    case 'expired':
      return STRINGS.licenseReasonExpired
    case 'revoked':
      return STRINGS.licenseReasonRevoked
    case 'stale':
      return STRINGS.licenseReasonStale
    default:
      return STRINGS.licenseReasonMissing
  }
}

export function ActivationPage({ api, license, onLicenseUpdated }: ActivationPageProps) {
  const [keyInput, setKeyInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)

  const counting = cooldown > 0
  useEffect(() => {
    if (!counting) return
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [counting])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting || rechecking || cooldown > 0) return

    const formatted = formatLicenseKey(keyInput)
    setKeyInput(formatted)
    if (!formatted) {
      setError(STRINGS.licenseKeyIncomplete)
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const next = await api.activateLicense(formatted)
      onLicenseUpdated(next)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'bad_token' || err.code === 'sign_in_required') return
        if (err.code === 'rate_limited') {
          const wait = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? Math.ceil(err.retryAfterSeconds) : 30
          setCooldown(wait)
        }
        setError(err.message)
      } else {
        setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleRecheck = async () => {
    if (submitting || rechecking) return
    setRechecking(true)
    setError('')
    try {
      const next = await api.getLicense()
      onLicenseUpdated(next)
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required')) return
      setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setRechecking(false)
    }
  }

  const heading = resolveHeading(license.state)
  const reason = resolveReason(license.state)
  const stateTone = license.state === 'expired' || license.state === 'revoked' ? 'down' : 'warn'

  return (
    <section className="qm-page qm-activate-page" aria-labelledby="activate-page-title">
      <div className="qm-card qm-activate-card">
        <div className="qm-activate-head">
          <span className={`qm-activate-icon is-${stateTone}`} aria-hidden="true">
            <Glyph name="key" size={20} />
          </span>
          <div>
            <h1 id="activate-page-title" className="qm-title qm-activate-title">
              {heading}
            </h1>
            <p className="qm-activate-reason">{reason}</p>
          </div>
        </div>

        {(license.tail || license.label || (license.state === 'expired' && license.expires_at > 0)) && (
          <div className="qm-activate-meta">
            {license.tail && (
              <span>{STRINGS.licenseCurrentKeyMeta(license.tail, license.label)}</span>
            )}
            {!license.tail && license.label && <span>{license.label}</span>}
            {license.expires_at > 0 && (
              <span>
                {STRINGS.adminKeyExpiresAt(formatBeijingDateTime(license.expires_at))}
              </span>
            )}
          </div>
        )}

        {license.problem && (
          <p className="qm-note" data-tone={stateTone} role="status">
            <span>{license.problem}</span>
          </p>
        )}

        <form className="qm-activate-form" onSubmit={handleSubmit} noValidate>
          <div className="qm-auth-field qm-license-field">
            <label htmlFor="qm-activate-key">{STRINGS.licenseKeyLabel}</label>
            <input
              id="qm-activate-key"
              type="text"
              className={error ? 'qm-input qm-license-key-input is-invalid' : 'qm-input qm-license-key-input'}
              placeholder={STRINGS.licenseKeyPlaceholder}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={32}
              value={keyInput}
              disabled={submitting || rechecking}
              aria-invalid={error ? 'true' : undefined}
              aria-describedby={error ? 'qm-activate-key-err' : undefined}
              onChange={(e) => {
                setKeyInput(formatLicenseKey(e.target.value))
                if (error) setError('')
              }}
            />
            {error && (
              <p id="qm-activate-key-err" className="qm-field-error" role="alert">
                {error}
                {cooldown > 0 ? `（${STRINGS.authRateLimitedWait(cooldown)}）` : ''}
              </p>
            )}
          </div>

          <div className="qm-activate-actions">
            <button
              type="submit"
              className="qm-btn primary qm-activate-submit"
              disabled={submitting || rechecking || cooldown > 0 || !keyInput.trim()}
            >
              {submitting ? STRINGS.licenseActivatingBtn : STRINGS.licenseActivateBtn}
            </button>

            {license.state === 'stale' && (
              <button
                type="button"
                className="qm-btn"
                disabled={submitting || rechecking}
                onClick={() => void handleRecheck()}
              >
                <Glyph name="refresh" size={14} />
                <span>{rechecking ? STRINGS.licenseRecheckingBtn : STRINGS.licenseRecheckBtn}</span>
              </button>
            )}
          </div>
        </form>

        <div className="qm-activate-foot">
          <p>{STRINGS.licenseSettingsHint}</p>
          <p>{STRINGS.licensePrivacyFoot}</p>
        </div>
      </div>
    </section>
  )
}
