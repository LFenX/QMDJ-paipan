import type { Palace, PaipanChart } from '../api/types'
import { PALACE_GRID_ORDER, pad2 } from '../paipan/constants'
import { STRINGS } from '../strings'

export interface PaipanBoardProps {
  chart: PaipanChart
  stale: boolean
  submitting?: boolean
  onRefreshStale?: () => void
}

function formatSolarEcho(chart: PaipanChart): string | null {
  if (!chart.solar) return null
  const { year, month, day, hour, minute } = chart.solar
  return `${year}-${pad2(month)}-${pad2(day)} ${pad2(hour)}:${pad2(minute)}`
}

function PalaceCell({
  palace,
  isZhifu,
}: {
  palace: Palace
  isZhifu: boolean
}) {
  const isCenter = palace.number === 5

  if (isCenter) {
    return (
      <div
        className="qm-palace is-center"
        data-palace={palace.palace}
        data-palace-number={palace.number}
      >
        <div className="qm-palace-top is-center">
          <span
            className={isZhifu ? 'qm-palace-star is-zhifu' : 'qm-palace-star'}
            data-field="star"
            data-zhifu={isZhifu ? 'true' : undefined}
          >
            <span className="qm-star-text">{palace.star}</span>
            {isZhifu && (
              <span
                className="qm-role-badge is-zhifu"
                title={STRINGS.paipanBadgeZhifuAria}
                aria-label={STRINGS.paipanBadgeZhifuAria}
              >
                {STRINGS.paipanBadgeZhifu}
              </span>
            )}
          </span>
        </div>

        <div className="qm-palace-stems is-center">
          <div className="qm-stem-col is-earth" data-field="earth">
            {palace.earth.map((item, idx) => (
              <span key={`${item}-${idx}`} className="qm-stem-line">
                {item}
              </span>
            ))}
          </div>
        </div>

        <div className="qm-palace-bottom">
          <span aria-hidden="true" />
          <span className="qm-palace-name">{palace.palace}</span>
        </div>
      </div>
    )
  }

  return (
    <div
      className="qm-palace"
      data-palace={palace.palace}
      data-palace-number={palace.number}
    >
      <div className="qm-palace-top">
        <span className="qm-palace-god" data-field="god">
          {palace.god}
        </span>
        <span
          className={isZhifu ? 'qm-palace-star is-zhifu' : 'qm-palace-star'}
          data-field="star"
          data-zhifu={isZhifu ? 'true' : undefined}
        >
          <span className="qm-star-text">{palace.star}</span>
          {isZhifu && (
            <span
              className="qm-role-badge is-zhifu"
              title={STRINGS.paipanBadgeZhifuAria}
              aria-label={STRINGS.paipanBadgeZhifuAria}
            >
              {STRINGS.paipanBadgeZhifu}
            </span>
          )}
        </span>
      </div>

      <div className="qm-palace-stems">
        <div className="qm-stem-col is-heaven" data-field="heaven">
          {palace.heaven.map((item, idx) => (
            <span key={`${item}-${idx}`} className="qm-stem-line">
              {item}
            </span>
          ))}
        </div>
        <span className="qm-stem-plus" aria-hidden="true">
          +
        </span>
        <div className="qm-stem-col is-earth" data-field="earth">
          {palace.earth.map((item, idx) => (
            <span key={`${item}-${idx}`} className="qm-stem-line">
              {item}
            </span>
          ))}
        </div>
      </div>

      <div className="qm-palace-bottom">
        <span
          className={palace.is_zhishi ? 'qm-palace-door is-zhishi' : 'qm-palace-door'}
          data-field="door"
          data-zhishi={palace.is_zhishi ? 'true' : undefined}
        >
          <span className="qm-door-text">{palace.door}</span>
          {palace.is_zhishi && (
            <span
              className="qm-role-badge is-zhishi"
              title={STRINGS.paipanBadgeZhishiAria}
              aria-label={STRINGS.paipanBadgeZhishiAria}
            >
              {STRINGS.paipanBadgeZhishi}
            </span>
          )}
        </span>
        <span className="qm-palace-name">{palace.palace}</span>
      </div>
    </div>
  )
}

export function PaipanBoard({ chart, stale, submitting = false, onRefreshStale }: PaipanBoardProps) {
  const byNumber = new Map<number, Palace>(chart.palaces.map((p) => [p.number, p]))
  const orderedPalaces = PALACE_GRID_ORDER.map((num) => byNumber.get(num)).filter(
    (p): p is Palace => p !== undefined,
  )
  const solarEcho = formatSolarEcho(chart)

  return (
    <div className="qm-result-wrap" data-stale={stale ? 'true' : undefined}>
      {stale && (
        <div className="qm-note qm-stale-bar" data-tone="warn" role="status">
          <span>{STRINGS.paipanStaleNotice}</span>
          {onRefreshStale && (
            <button
              type="button"
              className="qm-btn small primary"
              disabled={submitting}
              onClick={onRefreshStale}
            >
              {STRINGS.paipanStaleAction}
            </button>
          )}
        </div>
      )}

      <div className="qm-card qm-result-card">
        <div className="qm-summary-head">
          <p className="qm-summary-header-line">{chart.header}</p>
          <div className="qm-summary-tags">
            <span className="qm-tag is-accent qm-mono">{chart.board_key}</span>
            {stale && <span className="qm-tag is-warn">{STRINGS.paipanStaleTag}</span>}
          </div>
        </div>

        <dl className="qm-summary-grid">
          <div className="qm-summary-item is-pillars">
            <dt>{STRINGS.paipanSummaryPillars}</dt>
            <dd>
              <span>{chart.pillars.year}年</span>
              <span>{chart.pillars.month}月</span>
              <span>{chart.pillars.day}日</span>
              <span>{chart.pillars.hour}时</span>
            </dd>
          </div>
          <div className="qm-summary-item">
            <dt>{STRINGS.paipanSummaryJieqi}</dt>
            <dd>{chart.jieqi}</dd>
          </div>
          <div className="qm-summary-item">
            <dt>{STRINGS.paipanSummaryJu}</dt>
            <dd>
              {chart.dun}
              {chart.ju.number}局 · {chart.yuan}
            </dd>
          </div>
          <div className="qm-summary-item">
            <dt>{STRINGS.paipanSummaryXunshou}</dt>
            <dd>{chart.xunshou}</dd>
          </div>
          <div className="qm-summary-item">
            <dt>{STRINGS.paipanSummaryZhifu}</dt>
            <dd>
              {chart.zhifu.star} · {chart.zhifu.palace}
            </dd>
          </div>
          <div className="qm-summary-item">
            <dt>{STRINGS.paipanSummaryZhishi}</dt>
            <dd>
              {chart.zhishi.door}门 · {chart.zhishi.palace}
            </dd>
          </div>
          {chart.lunar && (
            <div className="qm-summary-item is-wide">
              <dt>{STRINGS.paipanSummaryLunar}</dt>
              <dd>
                {chart.lunar.text}（属{chart.lunar.zodiac}）
              </dd>
            </div>
          )}
          {solarEcho && (
            <div className="qm-summary-item">
              <dt>{STRINGS.paipanSummarySolar}</dt>
              <dd className="qm-mono">{solarEcho}</dd>
            </div>
          )}
        </dl>

        <div className="qm-board-legend" aria-hidden="true">
          <span className="qm-legend-item is-god">
            <i className="qm-legend-swatch" />
            {STRINGS.paipanLegendGod}
          </span>
          <span className="qm-legend-item is-star">
            <i className="qm-legend-swatch" />
            {STRINGS.paipanLegendStar}
          </span>
          <span className="qm-legend-item is-heaven">
            <i className="qm-legend-swatch" />
            {STRINGS.paipanLegendHeaven}
          </span>
          <span className="qm-legend-plus">+</span>
          <span className="qm-legend-item is-earth">
            <i className="qm-legend-swatch" />
            {STRINGS.paipanLegendEarth}
          </span>
          <span className="qm-legend-item is-door">
            <i className="qm-legend-swatch" />
            {STRINGS.paipanLegendDoor}
          </span>
          <span className="qm-legend-sep" />
          <span className="qm-legend-badge-item">
            <span className="qm-role-badge is-zhifu">{STRINGS.paipanBadgeZhifu}</span>
            {STRINGS.paipanSummaryZhifu}
          </span>
          <span className="qm-legend-badge-item">
            <span className="qm-role-badge is-zhishi">{STRINGS.paipanBadgeZhishi}</span>
            {STRINGS.paipanSummaryZhishi}
          </span>
        </div>

        <div className="qm-board-grid" role="region" aria-label={STRINGS.paipanBoardAria}>
          {orderedPalaces.map((palace) => (
            <PalaceCell
              key={palace.number}
              palace={palace}
              isZhifu={palace.palace === chart.zhifu.palace}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
