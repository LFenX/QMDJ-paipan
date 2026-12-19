/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { Account, AppInfo, CodePurpose } from '../api/types'
import { STRINGS } from '../strings'
import { resolveAccountErrorTarget } from './authErrors'
import type { AccountErrorTarget } from './authErrors'

type AuthView = 'login' | 'register' | 'reset'
type LoginMethod = 'otp' | 'password'

type FieldErrors = Partial<Record<AccountErrorTarget, string>>

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export interface LoginPageProps {
  api: ApiClient
  appInfo: AppInfo | null
  account: Account | null
  onSignedIn: (account: Account, requestedRemember: boolean) => void
}

export function LoginPage({ api, appInfo, account, onSignedIn }: LoginPageProps) {
  const [view, setView] = useState<AuthView>('login')
  const [method, setMethod] = useState<LoginMethod>('otp')
  const [email, setEmail] = useState(account?.last_email || '')
  const [emailEdited, setEmailEdited] = useState(false)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)

  const [otpCooldown, setOtpCooldown] = useState(0)
  const [rateLimitCooldown, setRateLimitCooldown] = useState(0)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [info, setInfo] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [runtimeUnconfigured, setRuntimeUnconfigured] = useState<string | null>(null)

  useEffect(() => {
    if (!emailEdited && account?.last_email && !email) {
      setEmail(account.last_email)
    }
  }, [account?.last_email, email, emailEdited])

  const otpCounting = otpCooldown > 0
  useEffect(() => {
    if (!otpCounting) return
    const timer = window.setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [otpCounting])

  const rateCounting = rateLimitCooldown > 0
  useEffect(() => {
    if (!rateCounting) return
    const timer = window.setInterval(() => {
      setRateLimitCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [rateCounting])

  const serviceUnconfigured =
    (appInfo !== null && !appInfo.account_service_configured) || runtimeUnconfigured !== null
  const needsCode = view !== 'login' || method === 'otp'
  const needsPassword = view === 'register' || view === 'reset' || method === 'password'

  const clearErrors = () => {
    setFieldErrors({})
  }

  const switchView = (nextView: AuthView, nextInfo = '') => {
    setView(nextView)
    setCode('')
    setPassword('')
    setFieldErrors({})
    setInfo(nextInfo)
  }

  const handleApiFailure = (err: unknown) => {
    if (!(err instanceof ApiError)) {
      setFieldErrors({ form: err instanceof Error ? err.message : STRINGS.genericNetworkError })
      return
    }

    if (err.code === 'bad_token') {
      return
    }

    if (err.code === 'service_not_configured') {
      setRuntimeUnconfigured(err.message || STRINGS.authServiceNotConfigured)
      setFieldErrors({})
      setInfo('')
      return
    }

    if (err.code === 'account_not_found' && view !== 'register') {
      switchView('register', err.message || STRINGS.authSwitchedToRegister)
      return
    }

    if (err.code === 'account_exists' && view === 'register') {
      setMethod('otp')
      switchView('login', err.message || STRINGS.authSwitchedToLogin)
      return
    }

    if (err.code === 'otp_cooldown') {
      const wait = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? Math.ceil(err.retryAfterSeconds) : 60
      setOtpCooldown(wait)
      setFieldErrors({ form: err.message })
      return
    }

    if (err.code === 'rate_limited') {
      const wait = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? Math.ceil(err.retryAfterSeconds) : 30
      setRateLimitCooldown(wait)
      setFieldErrors({ form: err.message })
      return
    }

    const target = resolveAccountErrorTarget(err.code, {
      email: true,
      code: needsCode,
      password: needsPassword,
      current_password: false,
    })
    setFieldErrors({ [target]: err.message })
  }

  const handleSendCode = async () => {
    if (sending || submitting || serviceUnconfigured || otpCooldown > 0 || rateLimitCooldown > 0) return

    const trimmedEmail = email.trim()
    if (!trimmedEmail || !SIMPLE_EMAIL_RE.test(trimmedEmail)) {
      setFieldErrors({ email: STRINGS.authErrEmailRequired })
      return
    }

    const purpose: CodePurpose = view === 'register' ? 'register' : view === 'reset' ? 'reset' : 'login'
    setSending(true)
    clearErrors()
    setInfo('')

    try {
      const res = await api.sendCode({ email: trimmedEmail, purpose })
      setOtpCooldown(res.cooldown_seconds > 0 ? Math.ceil(res.cooldown_seconds) : 60)
      const minutes = Math.max(1, Math.round((res.expires_in_seconds || 600) / 60))
      if (purpose === 'register') {
        setInfo(STRINGS.authCodeSentRegister(trimmedEmail, minutes))
      } else if (purpose === 'reset') {
        setInfo(STRINGS.authCodeSentReset(trimmedEmail, minutes))
      } else {
        setInfo(STRINGS.authCodeSentLogin(trimmedEmail, minutes))
      }
    } catch (err) {
      handleApiFailure(err)
    } finally {
      setSending(false)
    }
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting || sending || serviceUnconfigured || rateLimitCooldown > 0) return

    const trimmedEmail = email.trim()
    const trimmedCode = code.trim()
    const nextErrors: FieldErrors = {}

    if (!trimmedEmail || !SIMPLE_EMAIL_RE.test(trimmedEmail)) {
      nextErrors.email = STRINGS.authErrEmailRequired
    }

    if (needsCode && !/^\d{6}$/.test(trimmedCode)) {
      nextErrors.code = STRINGS.authErrCodeInvalid
    }

    if (view === 'login' && method === 'password' && !password) {
      nextErrors.password = STRINGS.authErrPasswordRequired
    }
    if (view === 'reset' && (password.length < 8 || password.length > 128)) {
      nextErrors.password = STRINGS.authErrPasswordLength
    }
    if (view === 'register' && password.length > 0 && (password.length < 8 || password.length > 128)) {
      nextErrors.password = STRINGS.authErrPasswordLength
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }

    setSubmitting(true)
    clearErrors()
    setInfo('')

    try {
      if (view === 'reset') {
        await api.resetPassword({
          email: trimmedEmail,
          code: trimmedCode,
          new_password: password,
        })
        setMethod('password')
        switchView('login', STRINGS.authResetDone)
        return
      }

      if (view === 'register') {
        const result = await api.register({
          email: trimmedEmail,
          code: trimmedCode,
          remember,
          ...(password ? { password } : {}),
        })
        onSignedIn(result, remember)
        return
      }

      const result =
        method === 'otp'
          ? await api.loginWithCode({
              email: trimmedEmail,
              code: trimmedCode,
              remember,
            })
          : await api.loginWithPassword({
              email: trimmedEmail,
              password,
              remember,
            })
      onSignedIn(result, remember)
    } catch (err) {
      handleApiFailure(err)
    } finally {
      setSubmitting(false)
    }
  }

  const sendDisabled =
    serviceUnconfigured || sending || submitting || otpCooldown > 0 || rateLimitCooldown > 0 || !email.trim()
  const submitDisabled = serviceUnconfigured || submitting || sending || rateLimitCooldown > 0

  const sendButtonLabel = sending
    ? STRINGS.authSendingCode
    : otpCooldown > 0
      ? STRINGS.authResendIn(otpCooldown)
      : STRINGS.authSendCode

  const submitLabel = submitting
    ? view === 'register'
      ? STRINGS.authSubmittingRegister
      : view === 'reset'
        ? STRINGS.authSubmittingReset
        : STRINGS.authSubmittingLogin
    : view === 'register'
      ? STRINGS.authSubmitRegister
      : view === 'reset'
        ? STRINGS.authSubmitReset
        : STRINGS.authSubmitLogin

  const formNote =
    view === 'register'
      ? STRINGS.authRegisterNote
      : view === 'reset'
        ? STRINGS.authResetNote
        : STRINGS.authLoginNote

  return (
    <section className="qm-page is-narrow" aria-labelledby="login-page-title">
      <div className="qm-page-head">
        <div>
          <h1 id="login-page-title" className="qm-title">
            {STRINGS.authPageTitle}
          </h1>
          <p className="qm-lead">{STRINGS.authPageLead}</p>
        </div>
      </div>

      <div className="qm-card qm-auth-card">
        <form className="qm-auth-form" onSubmit={handleSubmit} noValidate>
          {serviceUnconfigured && (
            <p className="qm-note" data-tone="warn" role="status">
              <span>{runtimeUnconfigured || STRINGS.authServiceNotConfiguredHint}</span>
            </p>
          )}

          {view === 'reset' ? (
            <h2 className="qm-auth-view-title">{STRINGS.authResetTitle}</h2>
          ) : (
            <div className="qm-auth-tabs" role="tablist" aria-label={STRINGS.authTabsAria}>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'login'}
                disabled={submitting || sending}
                onClick={() => view !== 'login' && switchView('login')}
              >
                {STRINGS.authTabLogin}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'register'}
                disabled={submitting || sending}
                onClick={() => view !== 'register' && switchView('register')}
              >
                {STRINGS.authTabRegister}
              </button>
            </div>
          )}

          <div className="qm-auth-field">
            <label htmlFor="qm-auth-email">{STRINGS.authEmailLabel}</label>
            <input
              id="qm-auth-email"
              type="email"
              className="qm-input"
              autoComplete="email"
              placeholder={STRINGS.authEmailPlaceholder}
              value={email}
              aria-invalid={fieldErrors.email ? 'true' : undefined}
              aria-describedby={fieldErrors.email ? 'qm-auth-email-err' : undefined}
              disabled={submitting || serviceUnconfigured}
              onChange={(e) => {
                setEmailEdited(true)
                setEmail(e.target.value)
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }))
              }}
            />
            {fieldErrors.email && (
              <p id="qm-auth-email-err" className="qm-field-error" role="alert">
                {fieldErrors.email}
              </p>
            )}
          </div>

          {needsCode && (
            <div className="qm-auth-field">
              <label htmlFor="qm-auth-code">{STRINGS.authCodeLabel}</label>
              <div className="qm-auth-code-row">
                <input
                  id="qm-auth-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="qm-input qm-auth-code-input"
                  placeholder={STRINGS.authCodePlaceholder}
                  value={code}
                  aria-invalid={fieldErrors.code ? 'true' : undefined}
                  aria-describedby={fieldErrors.code ? 'qm-auth-code-err' : undefined}
                  disabled={submitting || serviceUnconfigured}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D+/g, '').slice(0, 6))
                    if (fieldErrors.code) setFieldErrors((prev) => ({ ...prev, code: undefined }))
                  }}
                />
                <button
                  type="button"
                  className="qm-btn"
                  disabled={sendDisabled}
                  onClick={handleSendCode}
                >
                  {sendButtonLabel}
                </button>
              </div>
              {fieldErrors.code && (
                <p id="qm-auth-code-err" className="qm-field-error" role="alert">
                  {fieldErrors.code}
                </p>
              )}
            </div>
          )}

          {needsPassword && (
            <div className="qm-auth-field">
              <label htmlFor="qm-auth-password">
                {view === 'register'
                  ? STRINGS.authRegisterPasswordLabel
                  : view === 'reset'
                    ? STRINGS.authNewPasswordLabel
                    : STRINGS.authPasswordLabel}
              </label>
              <input
                id="qm-auth-password"
                type="password"
                className="qm-input"
                autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                placeholder={
                  view === 'register'
                    ? STRINGS.authRegisterPasswordPlaceholder
                    : view === 'reset'
                      ? STRINGS.authNewPasswordPlaceholder
                      : STRINGS.authPasswordPlaceholder
                }
                value={password}
                aria-invalid={fieldErrors.password ? 'true' : undefined}
                aria-describedby={fieldErrors.password ? 'qm-auth-password-err' : undefined}
                disabled={submitting || serviceUnconfigured}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }))
                }}
              />
              {fieldErrors.password && (
                <p id="qm-auth-password-err" className="qm-field-error" role="alert">
                  {fieldErrors.password}
                </p>
              )}
            </div>
          )}

          {view !== 'reset' && (
            <label className="qm-auth-remember">
              <input
                type="checkbox"
                checked={remember}
                disabled={submitting || serviceUnconfigured}
                onChange={(e) => setRemember(e.target.checked)}
              />
              <span>
                <b>{STRINGS.authRememberLabel}</b>
                <small>{remember ? STRINGS.authRememberOn : STRINGS.authRememberOff}</small>
              </span>
            </label>
          )}

          {info && (
            <p className="qm-note" data-tone="accent" role="status">
              <span>{info}</span>
            </p>
          )}

          {fieldErrors.form && (
            <p className="qm-note" data-tone="down" role="alert">
              <span>
                {fieldErrors.form}
                {rateLimitCooldown > 0 ? `（${STRINGS.authRateLimitedWait(rateLimitCooldown)}）` : ''}
              </span>
            </p>
          )}

          <div className="qm-auth-actions">
            <span className="qm-auth-links">
              {view === 'login' && (
                <button
                  type="button"
                  className="qm-auth-link"
                  disabled={submitting || sending}
                  onClick={() => {
                    setMethod((prev) => (prev === 'otp' ? 'password' : 'otp'))
                    clearErrors()
                    setInfo('')
                  }}
                >
                  {method === 'otp' ? STRINGS.authUsePassword : STRINGS.authUseCode}
                </button>
              )}
              {view === 'login' && method === 'password' && (
                <button
                  type="button"
                  className="qm-auth-link"
                  disabled={submitting || sending}
                  onClick={() => switchView('reset')}
                >
                  {STRINGS.authForgotPassword}
                </button>
              )}
              {view === 'reset' && (
                <button
                  type="button"
                  className="qm-auth-link"
                  disabled={submitting || sending}
                  onClick={() => switchView('login')}
                >
                  {STRINGS.authBackToLogin}
                </button>
              )}
            </span>

            <button type="submit" className="qm-btn primary" disabled={submitDisabled}>
              {submitLabel}
            </button>
          </div>

          <p className="qm-auth-note">{formNote}</p>
        </form>
      </div>
    </section>
  )
}
