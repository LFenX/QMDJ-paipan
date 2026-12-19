/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { Account, AppInfo, License } from '../api/types'
import { Avatar, AvatarPicker } from '../components/Avatar'
import { Glyph } from '../components/Glyph'
import { UpdateSettings, type Updates } from '../components/Update'
import {
  formatBeijingDateTime,
  formatDuration,
  formatLicenseKey,
  formatRemainingDays,
} from '../licenseFormat'
import { STRINGS } from '../strings'
import type { Theme } from '../theme'
import { resolveAccountErrorTarget } from './authErrors'

type PasswordFieldErrors = {
  current_password?: string
  password?: string
  confirm?: string
  form?: string
}

export interface SettingsPageProps {
  updates?: Updates
  api: ApiClient
  appInfo: AppInfo | null
  account: Account
  license?: License | null
  theme: Theme
  onSelectTheme: (theme: Theme) => void
  onAccountUpdated: (account: Account) => void
  onLicenseUpdated?: (license: License) => void
  onLoggedOut: (account: Account) => void
}

function licenseStateBadge(license: License): { text: string; className: string } {
  if (license.owner) {
    return { text: STRINGS.settingsLicenseOwnerTag, className: 'qm-tag is-accent' }
  }
  switch (license.state) {
    case 'active':
      return { text: STRINGS.settingsLicenseStateActive, className: 'qm-tag is-up' }
    case 'off':
      return { text: STRINGS.settingsLicenseStateOff, className: 'qm-tag is-up' }
    case 'expired':
      return { text: STRINGS.settingsLicenseStateExpired, className: 'qm-tag is-down' }
    case 'revoked':
      return { text: STRINGS.settingsLicenseStateRevoked, className: 'qm-tag is-down' }
    case 'stale':
      return { text: STRINGS.settingsLicenseStateStale, className: 'qm-tag is-warn' }
    default:
      return { text: STRINGS.settingsLicenseStateMissing, className: 'qm-tag is-warn' }
  }
}

export function SettingsPage({
  updates,
  api,
  appInfo,
  account,
  license,
  theme,
  onSelectTheme,
  onAccountUpdated,
  onLicenseUpdated,
  onLoggedOut,
}: SettingsPageProps) {
  const [pwdOpen, setPwdOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)
  const [pwdErrors, setPwdErrors] = useState<PasswordFieldErrors>({})
  const [pwdSuccess, setPwdSuccess] = useState('')
  const [rateLimitCooldown, setRateLimitCooldown] = useState(0)

  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [pickingAvatar, setPickingAvatar] = useState(false)

  const [keyFormOpen, setKeyFormOpen] = useState(false)
  const [newKeyInput, setNewKeyInput] = useState('')
  const [activatingKey, setActivatingKey] = useState(false)
  const [keyError, setKeyError] = useState('')
  const [keySuccess, setKeySuccess] = useState('')
  const [keyCooldown, setKeyCooldown] = useState(0)

  const keyCounting = keyCooldown > 0
  useEffect(() => {
    if (!keyCounting) return
    const timer = window.setInterval(() => {
      setKeyCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [keyCounting])

  const handleActivateNewKey = async (event: FormEvent) => {
    event.preventDefault()
    if (activatingKey || keyCooldown > 0) return

    const formatted = formatLicenseKey(newKeyInput)
    setNewKeyInput(formatted)
    if (!formatted) {
      setKeyError(STRINGS.licenseKeyIncomplete)
      return
    }

    setActivatingKey(true)
    setKeyError('')
    setKeySuccess('')
    try {
      const next = await api.activateLicense(formatted)
      onLicenseUpdated?.(next)
      setNewKeyInput('')
      setKeyFormOpen(false)
      setKeySuccess(STRINGS.settingsLicenseUpdatedDone)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'bad_token' || err.code === 'sign_in_required') return
        if (err.code === 'rate_limited') {
          const wait = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? Math.ceil(err.retryAfterSeconds) : 30
          setKeyCooldown(wait)
        }
        setKeyError(err.message)
      } else {
        setKeyError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      }
    } finally {
      setActivatingKey(false)
    }
  }

  const counting = rateLimitCooldown > 0
  useEffect(() => {
    if (!counting) return
    const timer = window.setInterval(() => {
      setRateLimitCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [counting])

  const resetPasswordForm = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setPwdErrors({})
  }

  const handleTogglePasswordForm = () => {
    setPwdSuccess('')
    setLogoutError('')
    resetPasswordForm()
    setPwdOpen((prev) => !prev)
  }

  const handleSavePassword = async (event: FormEvent) => {
    event.preventDefault()
    if (savingPassword || loggingOut || rateLimitCooldown > 0) return

    const nextErrors: PasswordFieldErrors = {}
    if (account.has_password && !currentPassword) {
      nextErrors.current_password = STRINGS.settingsErrCurrentPasswordRequired
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      nextErrors.password = STRINGS.authErrPasswordLength
    }
    if (confirmPassword !== newPassword) {
      nextErrors.confirm = STRINGS.settingsErrPasswordMismatch
    }
    if (Object.keys(nextErrors).length > 0) {
      setPwdErrors(nextErrors)
      return
    }

    const wasSetting = !account.has_password
    setSavingPassword(true)
    setPwdErrors({})
    setPwdSuccess('')

    try {
      const updated = await api.updatePassword({
        new_password: newPassword,
        ...(account.has_password ? { current_password: currentPassword } : {}),
      })
      onAccountUpdated(updated)
      resetPasswordForm()
      setPwdOpen(false)
      setPwdSuccess(wasSetting ? STRINGS.settingsPasswordSetDone : STRINGS.settingsPasswordUpdatedDone)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'bad_token' || err.code === 'sign_in_required') return
        if (err.code === 'rate_limited') {
          const wait = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? Math.ceil(err.retryAfterSeconds) : 30
          setRateLimitCooldown(wait)
          setPwdErrors({ form: err.message })
          return
        }
        // On /api/account/password, invalid_credentials refers to current_password when changing password.
        if (err.code === 'invalid_credentials' && account.has_password) {
          setPwdErrors({ current_password: err.message })
          return
        }
        const target = resolveAccountErrorTarget(err.code, {
          email: false,
          code: false,
          password: true,
          current_password: account.has_password,
        })
        if (target === 'current_password' || target === 'password') {
          setPwdErrors({ [target]: err.message })
        } else {
          setPwdErrors({ form: err.message })
        }
      } else {
        setPwdErrors({ form: err instanceof Error ? err.message : STRINGS.genericNetworkError })
      }
    } finally {
      setSavingPassword(false)
    }
  }

  const handleLogout = async () => {
    if (loggingOut || savingPassword) return
    setLoggingOut(true)
    setLogoutError('')
    setPwdSuccess('')
    try {
      const nextAccount = await api.logout()
      onLoggedOut(nextAccount)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_token') return
      setLogoutError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <section className="qm-page qm-settings-page" aria-labelledby="settings-page-title">
      <div className="qm-page-head" style={{ marginBottom: '4px' }}>
        <div>
          <h1 id="settings-page-title" className="qm-title">
            {STRINGS.settingsPageTitle}
          </h1>
          <p className="qm-lead">{STRINGS.settingsPageLead}</p>
        </div>
      </div>

      <div className="qm-settings-section">
        <h2 className="qm-settings-section-title">{STRINGS.settingsSecAccount}</h2>
        <div className="qm-card qm-settings-card">
          <div className="qm-account-head">
            <div className="qm-account-identity">
              <button
                type="button"
                className="qm-profile-face"
                disabled={loggingOut}
                title={STRINGS.avatarEditTitle}
                aria-label={STRINGS.avatarEditAria}
                onClick={() => setPickingAvatar(true)}
              >
                <Avatar value={account.avatar} seed={account.email} size={56} />
                <span className="qm-profile-edit" aria-hidden="true">
                  <Glyph name="edit" size={12} />
                </span>
              </button>
              <div className="qm-account-copy">
                <strong title={account.email}>{account.email}</strong>
                <div className="qm-account-meta">
                  <span className={account.has_password ? 'qm-tag is-up' : 'qm-tag'}>
                    {account.has_password
                      ? STRINGS.settingsHasPasswordTag
                      : STRINGS.settingsNoPasswordTag}
                  </span>
                  <span className="qm-tag">
                    {account.remember
                      ? STRINGS.settingsRememberOnTag
                      : STRINGS.settingsRememberOffTag}
                  </span>
                  {account.offline && (
                    <span className="qm-tag is-warn">{STRINGS.statusOffline}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="qm-account-actions">
              <button
                type="button"
                className="qm-btn"
                disabled={loggingOut}
                aria-expanded={pwdOpen}
                onClick={handleTogglePasswordForm}
              >
                <Glyph name="key" size={14} />
                <span>
                  {account.has_password
                    ? STRINGS.settingsChangePasswordBtn
                    : STRINGS.settingsSetPasswordBtn}
                </span>
              </button>
              <button
                type="button"
                className="qm-btn danger"
                disabled={loggingOut || savingPassword}
                onClick={() => void handleLogout()}
              >
                {loggingOut ? STRINGS.settingsLoggingOut : STRINGS.settingsLogoutBtn}
              </button>
            </div>
          </div>

          {account.offline && (
            <p className="qm-note" data-tone="warn" role="status">
              <span>{STRINGS.settingsOfflineNote}</span>
            </p>
          )}

          {pwdSuccess && (
            <p className="qm-note" data-tone="up" role="status">
              <Glyph name="check" size={15} />
              <span>{pwdSuccess}</span>
            </p>
          )}

          {logoutError && (
            <p className="qm-note" data-tone="down" role="alert">
              <span>{logoutError}</span>
            </p>
          )}

          {pwdOpen && (
            <form className="qm-pwd-form" onSubmit={handleSavePassword} noValidate>
              {account.has_password && (
                <div className="qm-auth-field">
                  <label htmlFor="qm-pwd-current">{STRINGS.settingsCurrentPasswordLabel}</label>
                  <input
                    id="qm-pwd-current"
                    type="password"
                    className="qm-input"
                    autoComplete="current-password"
                    placeholder={STRINGS.settingsCurrentPasswordPlaceholder}
                    value={currentPassword}
                    aria-invalid={pwdErrors.current_password ? 'true' : undefined}
                    aria-describedby={pwdErrors.current_password ? 'qm-pwd-current-err' : undefined}
                    disabled={savingPassword}
                    onChange={(e) => {
                      setCurrentPassword(e.target.value)
                      if (pwdErrors.current_password) {
                        setPwdErrors((prev) => ({ ...prev, current_password: undefined }))
                      }
                    }}
                  />
                  {pwdErrors.current_password && (
                    <p id="qm-pwd-current-err" className="qm-field-error" role="alert">
                      {pwdErrors.current_password}
                    </p>
                  )}
                </div>
              )}

              <div className="qm-auth-field">
                <label htmlFor="qm-pwd-new">{STRINGS.settingsNewPasswordLabel}</label>
                <input
                  id="qm-pwd-new"
                  type="password"
                  className="qm-input"
                  autoComplete="new-password"
                  placeholder={STRINGS.settingsNewPasswordPlaceholder}
                  value={newPassword}
                  aria-invalid={pwdErrors.password ? 'true' : undefined}
                  aria-describedby={pwdErrors.password ? 'qm-pwd-new-err' : undefined}
                  disabled={savingPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value)
                    if (pwdErrors.password) setPwdErrors((prev) => ({ ...prev, password: undefined }))
                  }}
                />
                {pwdErrors.password && (
                  <p id="qm-pwd-new-err" className="qm-field-error" role="alert">
                    {pwdErrors.password}
                  </p>
                )}
              </div>

              <div className="qm-auth-field">
                <label htmlFor="qm-pwd-confirm">{STRINGS.settingsConfirmPasswordLabel}</label>
                <input
                  id="qm-pwd-confirm"
                  type="password"
                  className="qm-input"
                  autoComplete="new-password"
                  placeholder={STRINGS.settingsConfirmPasswordPlaceholder}
                  value={confirmPassword}
                  aria-invalid={pwdErrors.confirm ? 'true' : undefined}
                  aria-describedby={pwdErrors.confirm ? 'qm-pwd-confirm-err' : undefined}
                  disabled={savingPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value)
                    if (pwdErrors.confirm) setPwdErrors((prev) => ({ ...prev, confirm: undefined }))
                  }}
                />
                {pwdErrors.confirm && (
                  <p id="qm-pwd-confirm-err" className="qm-field-error" role="alert">
                    {pwdErrors.confirm}
                  </p>
                )}
              </div>

              {pwdErrors.form && (
                <p className="qm-note" data-tone="down" role="alert">
                  <span>
                    {pwdErrors.form}
                    {rateLimitCooldown > 0 ? `（${STRINGS.authRateLimitedWait(rateLimitCooldown)}）` : ''}
                  </span>
                </p>
              )}

              <div className="qm-pwd-form-actions">
                <button
                  type="button"
                  className="qm-btn"
                  disabled={savingPassword}
                  onClick={() => {
                    resetPasswordForm()
                    setPwdOpen(false)
                  }}
                >
                  {STRINGS.settingsCancelBtn}
                </button>
                <button
                  type="submit"
                  className="qm-btn primary"
                  disabled={savingPassword || rateLimitCooldown > 0}
                >
                  {savingPassword ? STRINGS.settingsSavingPassword : STRINGS.settingsSavePasswordBtn}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {license && (
        <div className="qm-settings-section">
          <h2 className="qm-settings-section-title">{STRINGS.settingsSecLicense}</h2>
          <div className="qm-card qm-settings-card">
            <div className="qm-setting-row">
              <div className="qm-setting-copy">
                <strong>{STRINGS.settingsLicenseStateLabel}</strong>
                {license.label && <small>{`${STRINGS.settingsLicenseLabelField}：${license.label}`}</small>}
              </div>
              <div className="qm-license-row-right">
                <span className={licenseStateBadge(license).className}>
                  {licenseStateBadge(license).text}
                </span>
                {!license.owner && license.state !== 'off' && (
                  <button
                    type="button"
                    className="qm-btn small"
                    aria-expanded={keyFormOpen}
                    onClick={() => {
                      setKeySuccess('')
                      setKeyError('')
                      setNewKeyInput('')
                      setKeyFormOpen((prev) => !prev)
                    }}
                  >
                    {license.state === 'active'
                      ? STRINGS.settingsLicenseChangeBtn
                      : STRINGS.settingsLicenseEnterBtn}
                  </button>
                )}
              </div>
            </div>

            {license.problem && (
              <p className="qm-note" data-tone="warn" role="status">
                <span>{license.problem}</span>
              </p>
            )}

            {keySuccess && (
              <p className="qm-note" data-tone="up" role="status">
                <Glyph name="check" size={15} />
                <span>{keySuccess}</span>
              </p>
            )}

            {keyFormOpen && (
              <form className="qm-pwd-form qm-license-replace-form" onSubmit={handleActivateNewKey} noValidate>
                <p className="qm-license-replace-hint">{STRINGS.settingsLicenseReplaceHint}</p>
                <div className="qm-auth-field qm-license-field">
                  <label htmlFor="qm-settings-license-key">{STRINGS.licenseKeyLabel}</label>
                  <input
                    id="qm-settings-license-key"
                    type="text"
                    className={
                      keyError ? 'qm-input qm-license-key-input is-invalid' : 'qm-input qm-license-key-input'
                    }
                    placeholder={STRINGS.licenseKeyPlaceholder}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={32}
                    value={newKeyInput}
                    disabled={activatingKey}
                    aria-invalid={keyError ? 'true' : undefined}
                    aria-describedby={keyError ? 'qm-settings-license-key-err' : undefined}
                    onChange={(e) => {
                      setNewKeyInput(formatLicenseKey(e.target.value))
                      if (keyError) setKeyError('')
                    }}
                  />
                  {keyError && (
                    <p id="qm-settings-license-key-err" className="qm-field-error" role="alert">
                      {keyError}
                      {keyCooldown > 0 ? `（${STRINGS.authRateLimitedWait(keyCooldown)}）` : ''}
                    </p>
                  )}
                </div>
                <div className="qm-pwd-form-actions">
                  <button
                    type="button"
                    className="qm-btn"
                    disabled={activatingKey}
                    onClick={() => {
                      setNewKeyInput('')
                      setKeyError('')
                      setKeyFormOpen(false)
                    }}
                  >
                    {STRINGS.settingsCancelBtn}
                  </button>
                  <button
                    type="submit"
                    className="qm-btn primary"
                    disabled={activatingKey || keyCooldown > 0 || !newKeyInput.trim()}
                  >
                    {activatingKey ? STRINGS.licenseActivatingBtn : STRINGS.licenseActivateBtn}
                  </button>
                </div>
              </form>
            )}

            {license.tail && (
              <div className="qm-setting-row">
                <div className="qm-setting-copy">
                  <strong>{STRINGS.settingsLicenseTailField}</strong>
                </div>
                <span className="qm-setting-value qm-mono">****-{license.tail}</span>
              </div>
            )}

            {license.state !== 'off' && (
              <div className="qm-setting-row">
                <div className="qm-setting-copy">
                  <strong>{STRINGS.settingsLicenseExpiresField}</strong>
                </div>
                <span className="qm-setting-value">
                  {license.owner
                    ? STRINGS.settingsLicenseOwnerPermanent
                    : license.expires_at === 0
                      ? STRINGS.settingsLicenseNeverExpires
                      : `${formatBeijingDateTime(license.expires_at)}（${formatRemainingDays(license.expires_at)}）`}
                </span>
              </div>
            )}

            <div className="qm-setting-row">
              <div className="qm-setting-copy">
                <strong>{STRINGS.settingsLicenseUsageToday}</strong>
              </div>
              <span className="qm-setting-value" data-field="usage-today">
                {formatDuration(license.usage.today_seconds)}
              </span>
            </div>

            <div className="qm-setting-row">
              <div className="qm-setting-copy">
                <strong>{STRINGS.settingsLicenseUsageTotal}</strong>
              </div>
              <span className="qm-setting-value" data-field="usage-total">
                {formatDuration(license.usage.total_seconds)}
              </span>
            </div>

            <p className="qm-license-privacy-note">{STRINGS.settingsLicensePrivacyNote}</p>
          </div>
        </div>
      )}

      <div className="qm-settings-section">
        <h2 className="qm-settings-section-title">{STRINGS.settingsSecAppearance}</h2>
        <div className="qm-card qm-settings-card">
          <div className="qm-setting-row">
            <div className="qm-setting-copy">
              <strong>{STRINGS.settingsThemeLabel}</strong>
              <small>{STRINGS.settingsThemeDesc}</small>
            </div>
            <div className="qm-theme-seg" role="group" aria-label={STRINGS.settingsThemeGroupAria}>
              <button
                type="button"
                aria-pressed={theme === 'light'}
                onClick={() => onSelectTheme('light')}
              >
                <Glyph name="sun" size={14} />
                <span>{STRINGS.themeLightLabel}</span>
              </button>
              <button
                type="button"
                aria-pressed={theme === 'dark'}
                onClick={() => onSelectTheme('dark')}
              >
                <Glyph name="moon" size={14} />
                <span>{STRINGS.themeDarkLabel}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <UpdateSettings updates={updates} version={appInfo?.version} />
      <div className="qm-settings-section">
        <h2 className="qm-settings-section-title">{STRINGS.settingsSecAbout}</h2>
        <div className="qm-card qm-settings-card">
          <div className="qm-setting-row">
            <div className="qm-setting-copy">
              <strong>{STRINGS.settingsAppNameLabel}</strong>
            </div>
            <span className="qm-setting-value">{STRINGS.settingsAppFullName}</span>
          </div>
          {appInfo && (
            <div className="qm-setting-row">
              <div className="qm-setting-copy">
                <strong>{STRINGS.settingsAccountServiceLabel}</strong>
              </div>
              <span className={appInfo.account_service_configured ? 'qm-tag is-up' : 'qm-tag is-warn'}>
                {appInfo.account_service_configured
                  ? STRINGS.settingsServiceConfigured
                  : STRINGS.settingsServiceUnconfigured}
              </span>
            </div>
          )}
        </div>
      </div>
      {pickingAvatar && (
        <AvatarPicker
          value={account.avatar || ''}
          seed={account.email}
          save={async (avatar) => {
            const updated = await api.updateAvatar({ avatar })
            onAccountUpdated(updated)
          }}
          close={() => setPickingAvatar(false)}
        />
      )}
    </section>
  )
}
