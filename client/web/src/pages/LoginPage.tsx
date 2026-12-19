import type { Account, AppInfo } from '../api/types'
import { Glyph } from '../components/Glyph'
import { STRINGS } from '../strings'

export interface LoginPageProps {
  appInfo: AppInfo | null
  account: Account | null
}

export function LoginPage({ appInfo, account }: LoginPageProps) {
  const unconfigured = appInfo !== null && !appInfo.account_service_configured

  return (
    <section className="qm-page is-narrow" aria-labelledby="login-page-title">
      <div className="qm-page-head">
        <div>
          <h1 id="login-page-title" className="qm-title">
            {STRINGS.loginPlaceholderTitle}
          </h1>
          <p className="qm-lead">{STRINGS.loginPlaceholderLead}</p>
        </div>
      </div>

      <div className="qm-card qm-placeholder-card">
        <div className="qm-placeholder-head">
          <span className="qm-placeholder-icon" aria-hidden="true">
            <Glyph name="user" size={18} />
          </span>
          <h2 className="qm-h2">{STRINGS.loginPlaceholderCardTitle}</h2>
        </div>

        <p className="qm-placeholder-body">{STRINGS.loginPlaceholderCardDesc}</p>

        {unconfigured && (
          <p className="qm-note" data-tone="warn" role="status">
            {STRINGS.loginPlaceholderUnconfigured}
          </p>
        )}

        {account?.last_email && (
          <div className="qm-placeholder-meta">
            <span className="qm-muted">{STRINGS.loginPlaceholderLastEmail(account.last_email)}</span>
            <span className="qm-tag">ui-002</span>
          </div>
        )}
      </div>
    </section>
  )
}
