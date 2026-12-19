import { Glyph } from '../components/Glyph'
import { STRINGS } from '../strings'

export function PaipanPage() {
  return (
    <section className="qm-page" aria-labelledby="paipan-page-title">
      <div className="qm-page-head">
        <div>
          <h1 id="paipan-page-title" className="qm-title">
            {STRINGS.paipanPlaceholderTitle}
          </h1>
          <p className="qm-lead">{STRINGS.paipanPlaceholderLead}</p>
        </div>
      </div>

      <div className="qm-card qm-placeholder-card">
        <div className="qm-placeholder-head">
          <span className="qm-placeholder-icon" aria-hidden="true">
            <Glyph name="grid" size={18} />
          </span>
          <h2 className="qm-h2">{STRINGS.paipanPlaceholderCardTitle}</h2>
        </div>

        <p className="qm-placeholder-body">{STRINGS.paipanPlaceholderCardDesc}</p>

        <div className="qm-placeholder-meta">
          <span className="qm-muted">巽四 · 离九 · 坤二 / 震三 · 中五 · 兑七 / 艮八 · 坎一 · 乾六</span>
          <span className="qm-tag is-accent">ui-003</span>
        </div>
      </div>
    </section>
  )
}
