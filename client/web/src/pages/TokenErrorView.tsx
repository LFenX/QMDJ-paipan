import type { AppPlatform } from '../api/types'
import { BrandMark } from '../components/BrandMark'
import { Glyph } from '../components/Glyph'
import { STRINGS } from '../strings'

export interface TokenErrorViewProps {
  message?: string
  platform?: AppPlatform
  onRetry?: () => void
}

export function TokenErrorView({ message, platform = 'windows', onRetry }: TokenErrorViewProps) {
  const isAndroid = platform === 'android'
  return (
    <main className="qm-state-screen" role="alert">
      <div className="qm-card qm-state-card">
        <div className="qm-placeholder-head">
          <BrandMark size={28} />
          <h1 className="qm-title" style={{ fontSize: '22px' }}>
            {STRINGS.tokenErrorTitle}
          </h1>
        </div>
        <p className="qm-placeholder-body">
          {message || (isAndroid ? STRINGS.tokenErrorLeadAndroid : STRINGS.tokenErrorLead)}
        </p>
        <p className="qm-note" data-tone="down">
          <Glyph name="lock" size={16} />
          <span>{isAndroid ? STRINGS.tokenErrorHintAndroid : STRINGS.tokenErrorHint}</span>
        </p>
        {onRetry && (
          <div className="qm-state-actions">
            <button type="button" className="qm-btn" onClick={onRetry}>
              <Glyph name="refresh" size={14} />
              <span>{STRINGS.tokenErrorReload}</span>
            </button>
          </div>
        )}
      </div>
    </main>
  )
}
