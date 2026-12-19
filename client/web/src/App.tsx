import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiClient, ApiError } from './api/client'
import type { Account, AppInfo } from './api/types'
import { TopBar } from './components/TopBar'
import { UpdateCard, useUpdates } from './components/Update'
import type { PageView } from './components/TopBar'
import { LoginPage } from './pages/LoginPage'
import { PaipanPage } from './pages/PaipanPage'
import { SettingsPage } from './pages/SettingsPage'
import { TokenErrorView } from './pages/TokenErrorView'
import { STRINGS } from './strings'
import { applyTheme, resolveInitialTheme } from './theme'
import type { Theme } from './theme'

export interface AppProps {
  token: string
  client?: ApiClient
}

export function App({ token, client: injectedClient }: AppProps) {
  const [theme, setTheme] = useState<Theme>(() => resolveInitialTheme())
  const [page, setPage] = useState<PageView>('paipan')
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [account, setAccount] = useState<Account | null>(null)
  const [sessionNotice, setSessionNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tokenError, setTokenError] = useState<string | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [reloadSeq, setReloadSeq] = useState(0)

  const api = useMemo(() => {
    const instance = injectedClient ?? new ApiClient({ token })
    instance.onBadToken = () => setTokenError(STRINGS.tokenErrorLead)
    instance.onSignInRequired = () => {
      setAccount((prev) => (prev ? { ...prev, signed_in: false, email: '', avatar: '' } : prev))
      setSessionNotice(null)
      setPage('login')
    }
    return instance
  }, [injectedClient, token])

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

  const handleSignedIn = useCallback((nextAccount: Account, requestedRemember: boolean) => {
    setAccount(nextAccount)
    setPage('paipan')
    if (requestedRemember && !nextAccount.remember) {
      setSessionNotice(STRINGS.authRememberNotSaved)
    } else {
      setSessionNotice(null)
    }
  }, [])

  const handleLoggedOut = useCallback((nextAccount: Account) => {
    setAccount(nextAccount)
    setSessionNotice(null)
    setPage('login')
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setBootError(null)
    setTokenError(null)

    Promise.all([api.getApp(controller.signal), api.getAccount(controller.signal)])
      .then(([info, acc]) => {
        if (controller.signal.aborted) return
        setAppInfo(info)
        setAccount(acc)
        setPage(acc.signed_in ? 'paipan' : 'login')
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
  }, [api, reloadSeq])

  const updates = useUpdates(api, !loading && !bootError && !tokenError)

  if (tokenError !== null) {
    return <TokenErrorView message={tokenError} onRetry={() => setReloadSeq((n) => n + 1)} />
  }

  const showLogin = !account?.signed_in || page === 'login'
  const activePage: PageView = showLogin ? 'login' : page === 'settings' ? 'settings' : 'paipan'

  return (
    <div className="qm-shell">
      <a href="#main-content" className="qm-skip-link">
        {STRINGS.skipToMain}
      </a>

      <TopBar
        page={activePage}
        onNavigate={setPage}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        account={account}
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

            {/* Keep PaipanPage mounted while signed in so visiting Settings does not discard the active chart. */}
            <div className="qm-paipan-host" hidden={activePage !== 'paipan'}>
              <PaipanPage api={api} active={activePage === 'paipan'} />
            </div>

            {activePage === 'settings' && account && (
              <SettingsPage
                api={api}
                updates={updates}
                appInfo={appInfo}
                account={account}
                theme={theme}
                onSelectTheme={handleSelectTheme}
                onAccountUpdated={setAccount}
                onLoggedOut={handleLoggedOut}
              />
            )}
          </>
        )}
      </main>
    </div>
  )
}
