/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import type { Account } from '../api/types'
import { STRINGS } from '../strings'
import type { Theme } from '../theme'
import { Avatar } from './Avatar'
import { BeijingClock } from './BeijingClock'
import { Glyph } from './Glyph'
import { UpdateBar, isActionableUpdate } from './Update'
import type { Updates } from './Update'

export type PageView = 'paipan' | 'settings' | 'admin' | 'login'

export interface TopBarProps {
  page: PageView
  onNavigate: (page: PageView) => void
  theme: Theme
  onToggleTheme: () => void
  account: Account | null
  isOwner?: boolean
  updates?: Updates
}

export function TopBar({
  page,
  onNavigate,
  theme,
  onToggleTheme,
  account,
  isOwner = false,
  updates,
}: TopBarProps) {
  const themeLabel = theme === 'light' ? STRINGS.themeToDark : STRINGS.themeToLight
  const signedIn = Boolean(account?.signed_in)
  const showUpdate = Boolean(updates && isActionableUpdate(updates.status))

  const showBanner = Boolean(signedIn && account && (showUpdate || account.offline))

  return (
    <header
      className={showBanner ? 'qm-topbar has-banner' : 'qm-topbar'}
      aria-label={STRINGS.topBarAria}
    >
      <strong className="qm-wordmark">{STRINGS.appName}</strong>

      <nav className={isOwner ? 'qm-tb-nav has-admin' : 'qm-tb-nav'} aria-label={STRINGS.mainNavAria}>
        {signedIn ? (
          <>
            <button
              type="button"
              className="qm-tb-item"
              aria-current={page === 'paipan' ? 'page' : undefined}
              onClick={() => onNavigate('paipan')}
            >
              {STRINGS.navPaipan}
            </button>
            <button
              type="button"
              className="qm-tb-item"
              aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => onNavigate('settings')}
            >
              {STRINGS.navSettings}
            </button>
            {isOwner && (
              <button
                type="button"
                className="qm-tb-item"
                aria-current={page === 'admin' ? 'page' : undefined}
                onClick={() => onNavigate('admin')}
              >
                {STRINGS.navAdmin}
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            className="qm-tb-item"
            aria-current={page === 'login' ? 'page' : undefined}
            onClick={() => onNavigate('login')}
          >
            {STRINGS.navLogin}
          </button>
        )}
      </nav>

      {signedIn && account ? (
        <>
          {showUpdate && updates ? (
            <UpdateBar updates={updates} />
          ) : (
            <>
              {account.offline && (
                <span className="qm-tag is-warn qm-tb-offline" role="status" title={STRINGS.statusOfflineTitle}>
                  <span className="qm-status-dot is-offline" aria-hidden="true" />
                  {STRINGS.statusOffline}
                </span>
              )}

              <BeijingClock />
            </>
          )}

          <button
            type="button"
            className="qm-tb-avatar"
            title={account.email}
            aria-label={STRINGS.accountPillAria(account.email)}
            onClick={() => onNavigate('settings')}
          >
            <Avatar value={account.avatar} seed={account.email} size={30} />
          </button>
        </>
      ) : (
        <div className="qm-tb-right">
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
      )}
    </header>
  )
}
