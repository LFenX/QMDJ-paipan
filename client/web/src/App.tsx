import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiClient, ApiError } from './api/client'
import { resolvePlatform } from './api/types'
import type { Account, AppInfo, License } from './api/types'
import { TopBar } from './components/TopBar'
import type { PageView } from './components/TopBar'
import { UpdateCard, useUpdates } from './components/Update'
import { ActivationPage } from './pages/ActivationPage'
import { AdminPage } from './pages/AdminPage'
import { LoginPage } from './pages/LoginPage'
import { PaipanPage } from './pages/PaipanPage'
import { SettingsPage } from './pages/SettingsPage'
import { TokenErrorView } from './pages/TokenErrorView'
import { STRINGS } from './strings'
import { applyTheme, resolveInitialTheme } from './theme'
import type { Theme } from './theme'
import { useSessionRefresh } from './useSessionRefresh'

export interface AppProps {
  token: string
  client?: ApiClient
}

function isLicenseBlocked(license: License | null): boolean {
  return Boolean(license && !license.owner && license.state !== 'active' && license.state !== 'off')
}

function sameLicense(a: License | null, b: License): boolean {
  if (!a) return false
  return (
    a.state === b.state &&
    a.owner === b.owner &&
    a.label === b.label &&
    a.expires_at === b.expires_at &&
    a.tail === b.tail &&
    a.problem === b.problem &&
    (a.usage?.today_seconds ?? 0) === (b.usage?.today_seconds ?? 0) &&
    (a.usage?.total_seconds ?? 0) === (b.usage?.total_seconds ?? 0)
  )
}

function isAdminLocation(): boolean {
  if (typeof window === 'undefined') return false
  const hash = window.location.hash || ''
  const pathname = window.location.pathname || ''
  return /^#\/?admin(\/|$|\?)/i.test(hash) || /^\/admin(\/|$)/i.test(pathname)
}

function replaceLocationHash(nextHash: string): void {
  if (typeof window === 'undefined') return
  const base = `${window.location.pathname}${window.location.search}`
  const target = nextHash ? `${base}${nextHash}` : base
  if (`${base}${window.location.hash}` !== target) {
    window.history.replaceState(null, '', target)
  }
}

function clearAdminLocation(): void {
  if (typeof window === 'undefined') return
  if (/^#\/?admin(\/|$|\?)/i.test(window.location.hash || '')) {
    replaceLocationHash('')
  }
}

export function App({ token, client: injectedClient }: AppProps) {
  const [theme, setTheme] = useState<Theme>(() => resolveInitialTheme())
  const [page, setPage] = useState<PageView>('paipan')
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [account, setAccount] = useState<Account | null>(null)
  const [license, setLicense] = useState<License | null>(null)
  const [licenseGateOpen, setLicenseGateOpen] = useState(false)
  const [sessionNotice, setSessionNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tokenError, setTokenError] = useState<string | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [reloadSeq, setReloadSeq] = useState(0)

  const fetchLicenseQuietly = useCallback(async (client: ApiClient, signal?: AbortSignal): Promise<License | null> => {
    try {
      return await client.getLicense(signal)
    } catch (err) {
      if (signal?.aborted) throw err
      // Gracefully fall back when talking to an older backend that has not added /api/license yet.
      if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) {
        return null
      }
      if (err instanceof ApiError && (err.status === 401 || err.code === 'bad_token' || err.code === 'sign_in_required')) {
        throw err
      }
      return null
    }
  }, [])

  const handleSignInRequired = useCallback((nextAccount?: Account) => {
    setAccount((prev) => {
      if (nextAccount) {
        return {
          ...nextAccount,
          signed_in: false,
          email: '',
          avatar: '',
          offline: false,
          last_email: nextAccount.last_email || prev?.last_email || prev?.email || '',
        }
      }
      return prev ? { ...prev, signed_in: false, email: '', avatar: '', offline: false } : prev
    })
    setLicense(null)
    setLicenseGateOpen(false)
    setSessionNotice(null)
    clearAdminLocation()
    setPage('login')
  }, [])

  const api = useMemo(() => {
    const instance = injectedClient ?? new ApiClient({ token })
    instance.onBadToken = () => setTokenError(STRINGS.tokenErrorLead)
    instance.onSignInRequired = () => handleSignInRequired()
    instance.onLicenseRequired = () => {
      setLicenseGateOpen(true)
      clearAdminLocation()
      setPage('paipan')
      void instance
        .getLicense()
        .then((next) => {
          setLicense(next)
          setLicenseGateOpen(isLicenseBlocked(next))
        })
        .catch(() => {
          setLicense((prev) =>
            prev && isLicenseBlocked(prev)
              ? prev
              : {
                  state: 'missing',
                  owner: false,
                  label: '',
                  expires_at: 0,
                  tail: '',
                  problem: '',
                  usage: { today_seconds: 0, total_seconds: 0 },
                },
          )
        })
    }
    instance.onOwnerRequired = () => {
      setLicense((prev) => (prev ? { ...prev, owner: false } : prev))
      clearAdminLocation()
      setPage('paipan')
      setSessionNotice(STRINGS.adminOwnerRevokedNotice)
    }
    return instance
  }, [injectedClient, token, handleSignInRequired])

  useEffect(() => {
    applyTheme(theme, false)
  }, [theme])

  const handleSelectTheme = useCallback((next: Theme) => {
    applyTheme(next, true)
    setTheme(next)
  }, [])

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'light' ? 'dark' : 'light'
      applyTheme(next, true)
      return next
    })
  }, [])

  const handleNavigate = useCallback(
    (target: PageView) => {
      if (target === 'admin') {
        if (!license?.owner) {
          clearAdminLocation()
          setPage('paipan')
          return
        }
        replaceLocationHash('#/admin')
        setPage('admin')
        return
      }
      clearAdminLocation()
      setPage(target)
    },
    [license?.owner],
  )

  const handleLicenseUpdated = useCallback((next: License) => {
    setLicense(next)
    setLicenseGateOpen(isLicenseBlocked(next))
    if (!next.owner) {
      clearAdminLocation()
      setPage((prev) => (prev === 'admin' ? 'paipan' : prev))
    }
  }, [])

  const handleAccountRefreshed = useCallback((nextAccount: Account) => {
    setAccount((prev) => {
      if (!prev || prev.email !== nextAccount.email) {
        return nextAccount
      }
      if (prev.signed_in === nextAccount.signed_in && prev.offline === nextAccount.offline) {
        return prev
      }
      return {
        ...prev,
        signed_in: nextAccount.signed_in,
        offline: nextAccount.offline,
      }
    })
  }, [])

  const handleLicenseRefreshed = useCallback((nextLicense: License) => {
    setLicense((prev) => (sameLicense(prev, nextLicense) ? prev : nextLicense))
    // Keep the active chart on screen if a license becomes blocked in the background;
    // Settings updates immediately and the next paipan triggers ActivationPage.
    setLicenseGateOpen((prev) => prev && isLicenseBlocked(nextLicense))
    if (!nextLicense.owner) {
      clearAdminLocation()
      setPage((prev) => (prev === 'admin' ? 'paipan' : prev))
    }
  }, [])

  const handleSignedIn = useCallback(
    (nextAccount: Account, requestedRemember: boolean) => {
      setAccount(nextAccount)
      setLicense(null)
      setLicenseGateOpen(false)
      setPage('paipan')
      clearAdminLocation()
      if (requestedRemember && !nextAccount.remember) {
        setSessionNotice(STRINGS.authRememberNotSaved)
      } else {
        setSessionNotice(null)
      }
      void fetchLicenseQuietly(api)
        .then((lic) => {
          setLicense(lic)
          setLicenseGateOpen(isLicenseBlocked(lic))
        })
        .catch(() => {
          // Handled via global token/sign-in callbacks.
        })
    },
    [api, fetchLicenseQuietly],
  )

  const handleLoggedOut = useCallback((nextAccount: Account) => {
    setAccount(nextAccount)
    setLicense(null)
    setLicenseGateOpen(false)
    setSessionNotice(null)
    clearAdminLocation()
    setPage('login')
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setBootError(null)
    setTokenError(null)

    Promise.all([api.getApp(controller.signal), api.getAccount(controller.signal)])
      .then(async ([info, acc]) => {
        if (controller.signal.aborted) return
        setAppInfo(info)
        setAccount(acc)
        if (!acc.signed_in) {
          setLicense(null)
          setLicenseGateOpen(false)
          clearAdminLocation()
          setPage('login')
          return
        }
        const lic = await fetchLicenseQuietly(api, controller.signal)
        if (controller.signal.aborted) return
        setLicense(lic)
        setLicenseGateOpen(isLicenseBlocked(lic))
        if (isAdminLocation()) {
          if (lic?.owner) {
            setPage('admin')
          } else {
            clearAdminLocation()
            setPage('paipan')
          }
        } else {
          setPage('paipan')
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof ApiError && (err.status === 401 || err.code === 'bad_token')) {
          setTokenError(err.message || STRINGS.tokenErrorLead)
          return
        }
        setBootError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [api, fetchLicenseQuietly, reloadSeq])

  // Guard direct URL hash navigation (e.g. typing #/admin as a non-owner).
  useEffect(() => {
    const onHashChange = () => {
      if (!isAdminLocation()) return
      if (account?.signed_in && license?.owner) {
        setPage('admin')
      } else {
        clearAdminLocation()
        setPage(account?.signed_in ? 'paipan' : 'login')
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [account?.signed_in, license?.owner])

  const platform = resolvePlatform(appInfo?.platform)
  const updates = useUpdates(api, !loading && !bootError && !tokenError, platform)
  const sessionRefreshEnabled = !loading && !bootError && !tokenError && Boolean(account?.signed_in)
  useSessionRefresh({
    api,
    enabled: sessionRefreshEnabled,
    onAccountRefreshed: handleAccountRefreshed,
    onLicenseRefreshed: handleLicenseRefreshed,
    onSignedOut: handleSignInRequired,
  })

  if (tokenError !== null) {
    return (
      <TokenErrorView
        message={tokenError}
        platform={platform}
        onRetry={() => setReloadSeq((n) => n + 1)}
      />
    )
  }

  const isOwner = Boolean(license?.owner)
  const licenseBlocked = licenseGateOpen && isLicenseBlocked(license)
  const showLogin = !account?.signed_in || page === 'login'
  const activePage: PageView = showLogin
    ? 'login'
    : page === 'settings'
      ? 'settings'
      : page === 'admin' && isOwner
        ? 'admin'
        : 'paipan'

  return (
    <div className={activePage === 'admin' ? 'qm-shell is-wide' : 'qm-shell'}>
      <a href="#main-content" className="qm-skip-link">
        {STRINGS.skipToMain}
      </a>

      <TopBar
        page={activePage}
        onNavigate={handleNavigate}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        account={account}
        isOwner={isOwner}
        updates={updates}
      />

      <main id="main-content" className="qm-main" tabIndex={-1}>
        {loading ? (
          <section className="qm-page is-narrow" aria-busy="true">
            <div className="qm-card qm-placeholder-card" role="status">
              <h1 className="qm-h2">{STRINGS.loadingTitle}</h1>
              <p className="qm-placeholder-body">{STRINGS.loadingDesc}</p>
            </div>
          </section>
        ) : bootError ? (
          <section className="qm-page is-narrow" role="alert">
            <div className="qm-card qm-placeholder-card">
              <p className="qm-note" data-tone="down">
                <span>{bootError}</span>
              </p>
              <div className="qm-state-actions">
                <button
                  type="button"
                  className="qm-btn primary"
                  onClick={() => setReloadSeq((n) => n + 1)}
                >
                  {STRINGS.retryAction}
                </button>
              </div>
            </div>
          </section>
        ) : showLogin ? (
          <>
            <LoginPage api={api} appInfo={appInfo} account={account} onSignedIn={handleSignedIn} />
            <UpdateCard updates={updates} narrow />
          </>
        ) : (
          <>
            {sessionNotice && (
              <div className="qm-banner-wrap">
                <div className="qm-note" data-tone="warn" role="status">
                  <span>{sessionNotice}</span>
                  <button
                    type="button"
                    className="qm-btn small qm-banner-dismiss"
                    onClick={() => setSessionNotice(null)}
                  >
                    {STRINGS.dismissAction}
                  </button>
                </div>
              </div>
            )}

            {licenseBlocked && license ? (
              activePage === 'paipan' && (
                <ActivationPage
                  api={api}
                  license={license}
                  platform={platform}
                  onLicenseUpdated={handleLicenseUpdated}
                />
              )
            ) : (
              /* Keep PaipanPage mounted while activated so visiting Settings/Admin preserves the active chart. */
              <div className="qm-paipan-host" hidden={activePage !== 'paipan'}>
                <PaipanPage
                  api={api}
                  active={activePage === 'paipan'}
                  platform={platform}
                  onOpenSettings={() => handleNavigate('settings')}
                  onRequireSignIn={() => handleSignInRequired()}
                />
              </div>
            )}

            {activePage === 'settings' && account && (
              <SettingsPage
                api={api}
                updates={updates}
                appInfo={appInfo}
                account={account}
                license={license}
                theme={theme}
                onSelectTheme={handleSelectTheme}
                onAccountUpdated={setAccount}
                onLicenseUpdated={handleLicenseUpdated}
                onLoggedOut={handleLoggedOut}
              />
            )}

            {activePage === 'admin' && isOwner && (
              <AdminPage api={api} isOwner={isOwner} platform={platform} />
            )}
          </>
        )}
      </main>
    </div>
  )
}
