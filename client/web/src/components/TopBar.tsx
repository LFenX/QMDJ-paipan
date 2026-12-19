/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import type { Account, AppInfo } from '../api/types'
import { STRINGS } from '../strings'
import type { Theme } from '../theme'
import { BrandMark } from './BrandMark'
import { Glyph } from './Glyph'

export type PageView = 'paipan' | 'settings' | 'login'

export interface TopBarProps {
  page: PageView
  onNavigate: (page: PageView) => void
  theme: Theme
  onToggleTheme: () => void
  appInfo: AppInfo | null
  account: Account | null
}

export function TopBar({
  page,
  onNavigate,
  theme,
  onToggleTheme,
  appInfo,
  account,
}: TopBarProps) {
  const themeLabel = theme === 'light' ? STRINGS.themeToDark : STRINGS.themeToLight
  const signedIn = Boolean(account?.signed_in)

  return (
    <header className="qm-topbar" aria-label={STRINGS.topBarAria}>
      <div className="qm-tb-left">
        <div className="qm-brand">
          <BrandMark size={24} />
          <strong className="qm-wordmark">{STRINGS.appName}</strong>
          <span className="qm-brand-sub">{STRINGS.appSubtitle}</span>
        </div>
      </div>

      <span className="qm-tb-sep" aria-hidden="true" />

      <nav className="qm-tb-nav" aria-label={STRINGS.mainNavAria}>
        {signedIn ? (
          <>
            <button
              type="button"
              className="qm-tb-item"
              aria-current={page === 'paipan' ? 'page' : undefined}
              onClick={() => onNavigate('paipan')}
            >
              <Glyph name="grid" size={15} />
              <span>{STRINGS.navPaipan}</span>
            </button>
            <button
              type="button"
              className="qm-tb-item"
              aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => onNavigate('settings')}
            >
              <Glyph name="settings" size={15} />
              <span>{STRINGS.navSettings}</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className="qm-tb-item"
            aria-current={page === 'login' ? 'page' : undefined}
            onClick={() => onNavigate('login')}
          >
            <Glyph name="user" size={15} />
            <span>{STRINGS.navLogin}</span>
          </button>
        )}
      </nav>

      <div className="qm-tb-right">
        {signedIn && account?.offline && (
          <span className="qm-tag is-warn" role="status" title={STRINGS.statusOfflineTitle}>
            <span className="qm-status-dot is-offline" aria-hidden="true" />
            {STRINGS.statusOffline}
          </span>
        )}

        {account &&
          (signedIn ? (
            <button
              type="button"
              className="qm-account-pill is-signed"
              title={account.email}
              aria-label={STRINGS.accountPillAria(account.email)}
              onClick={() => onNavigate('settings')}
            >
              <span
                className={account.offline ? 'qm-status-dot is-offline' : 'qm-status-dot is-online'}
                aria-hidden="true"
              />
              <span className="qm-account-email">{account.email}</span>
            </button>
          ) : (
            <div className="qm-account-pill" title={STRINGS.statusSignedOut}>
              <span className="qm-status-dot" aria-hidden="true" />
              <span className="qm-account-email">{STRINGS.statusSignedOut}</span>
            </div>
          ))}

        {appInfo?.version && (
          <span className="qm-tb-version qm-mono">v{appInfo.version}</span>
        )}

        <span className="qm-tb-sep" aria-hidden="true" />

        <button
          type="button"
          className="qm-btn ghost small icon"
          onClick={onToggleTheme}
          title={themeLabel}
          aria-label={themeLabel}
        >
          <Glyph name={theme === 'light' ? 'moon' : 'sun'} size={15} />
        </button>
      </div>
    </header>
  )
}
