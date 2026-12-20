/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import type { ReactNode } from 'react'
import type { Palace, PaipanChart, SolarInput } from '../api/types'
import { PALACE_GRID_ORDER, PALACE_NAMES_BY_NUMBER } from '../paipan/constants'
import { STRINGS } from '../strings'

export interface PaipanBoardProps {
  chart: PaipanChart | null
  stale: boolean
  submitting?: boolean
  error?: string
  lunarNotice?: string
  onRefreshStale?: () => void
  onDismissError?: () => void
  onDismissLunarNotice?: () => void
  footerEnd?: ReactNode
}

function formatSolarEcho(solar: SolarInput): string {
  return `${solar.year}年${solar.month}月${solar.day}日 ${solar.hour}时${solar.minute}分`
}

function extractYearType(header: string): '平年' | '闰年' | null {
  const match = header.match(/[（(][^）)]*?(平年|闰年)[^）)]*?[）)]/)
  return match ? (match[1] as '平年' | '闰年') : null
}

function formatDoorName(door: string): string {
  return door.endsWith('门') ? door : `${door}门`
}

function EmptyPalaceCell({ number, name }: { number: number; name: string }) {
  const isCenter = number === 5
  return (
    <div
      className={isCenter ? 'qm-palace is-center' : 'qm-palace'}
      data-palace={name}
      data-palace-number={number}
    >
      <div className="qm-palace-bottom">
        {isCenter ? (
          <>
            <span className="qm-palace-name qm-palace-ji" title={STRINGS.paipanCenterJiTooltip}>
              {STRINGS.paipanCenterJi}
            </span>
            <span className="qm-palace-name" title={STRINGS.paipanCenterNameTooltip}>
              {STRINGS.paipanCenterName}
            </span>
          </>
        ) : (
          <>
            <span aria-hidden="true" />
            <span className="qm-palace-name" title={STRINGS.paipanTooltipPalace(name)}>
              {name}
            </span>
          </>
        )}
      </div>
    </div>
  )
}

function PalaceCell({ palace, isZhifu }: { palace: Palace; isZhifu: boolean }) {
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
            className={isZhifu ? 'qm-disc is-star is-zhifu' : 'qm-disc is-star'}
            data-field="star"
            data-zhifu={isZhifu ? 'true' : undefined}
            title={STRINGS.paipanTooltipStar(palace.star, isZhifu)}
          >
            <span className="qm-star-text">{palace.star}</span>
            {isZhifu && (
              <span
                className="qm-role-badge is-zhifu"
                aria-label={STRINGS.paipanBadgeZhifuAria}
              >
                {STRINGS.paipanBadgeZhifu}
              </span>
            )}
          </span>
        </div>

        <div className="qm-palace-stems is-center">
          <div
            className="qm-stem-col is-earth"
            data-field="earth"
            title={STRINGS.paipanTooltipEarth(palace.earth)}
          >
            {palace.earth.map((item, idx) => (
              <span key={`${item}-${idx}`} className="qm-stem-line">
                {item}
              </span>
            ))}
          </div>
        </div>

        <div className="qm-palace-bottom">
          <span className="qm-palace-name qm-palace-ji" title={STRINGS.paipanCenterJiTooltip}>
            {STRINGS.paipanCenterJi}
          </span>
          <span className="qm-palace-name" title={STRINGS.paipanCenterNameTooltip}>
            {STRINGS.paipanCenterName}
          </span>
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
        <span
          className="qm-disc is-god"
          data-field="god"
          title={STRINGS.paipanTooltipGod(palace.god)}
        >
          {palace.god}
        </span>
        <span
          className={isZhifu ? 'qm-disc is-star is-zhifu' : 'qm-disc is-star'}
          data-field="star"
          data-zhifu={isZhifu ? 'true' : undefined}
          title={STRINGS.paipanTooltipStar(palace.star, isZhifu)}
        >
          <span className="qm-star-text">{palace.star}</span>
          {isZhifu && (
            <span
              className="qm-role-badge is-zhifu"
              aria-label={STRINGS.paipanBadgeZhifuAria}
            >
              {STRINGS.paipanBadgeZhifu}
            </span>
          )}
        </span>
      </div>

      <div className="qm-palace-stems">
        <div
          className="qm-stem-col is-heaven"
          data-field="heaven"
          title={STRINGS.paipanTooltipHeaven(palace.heaven)}
        >
          {palace.heaven.map((item, idx) => (
            <span key={`${item}-${idx}`} className="qm-stem-line">
              {item}
            </span>
          ))}
        </div>
        <span className="qm-stem-plus" aria-hidden="true">
          +
        </span>
        <div
          className="qm-stem-col is-earth"
          data-field="earth"
          title={STRINGS.paipanTooltipEarth(palace.earth)}
        >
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
          title={STRINGS.paipanTooltipDoor(palace.door, palace.is_zhishi)}
        >
          <span className="qm-door-text">{palace.door}</span>
          {palace.is_zhishi && (
            <span
              className="qm-role-badge is-zhishi"
              aria-label={STRINGS.paipanBadgeZhishiAria}
            >
              {STRINGS.paipanBadgeZhishi}
            </span>
          )}
        </span>
        <span className="qm-palace-name" title={STRINGS.paipanTooltipPalace(palace.palace)}>
          {palace.palace}
        </span>
      </div>
    </div>
  )
}

export function PaipanBoard({
  chart,
  stale,
  submitting = false,
  error = '',
  lunarNotice = '',
  onRefreshStale,
  onDismissError,
  onDismissLunarNotice,
  footerEnd,
}: PaipanBoardProps) {
  const byNumber = chart ? new Map<number, Palace>(chart.palaces.map((p) => [p.number, p])) : null
  const solarEcho = chart?.solar ? formatSolarEcho(chart.solar) : null
  const yearType = chart ? extractYearType(chart.header) : null
  const zodiac = chart?.lunar?.zodiac || ''
  const zodiacLine = zodiac && yearType ? `属${zodiac}，${yearType}` : zodiac ? `属${zodiac}` : yearType || ''
  const hasEcho = Boolean(solarEcho || chart?.lunar?.text || zodiacLine)
  const hasOverlayNotice = Boolean(error || lunarNotice || stale)

  return (
    <div className="qm-result-wrap" data-stale={stale ? 'true' : undefined}>
      <div className="qm-info">
        <dl className="qm-pillars">
          <div className="qm-pillar">
            <dt>{STRINGS.paipanPillarYear}</dt>
            <dd className={chart ? undefined : 'qm-nil'}>
              {chart ? chart.pillars.year : STRINGS.paipanInfoNil}
            </dd>
          </div>
          <div className="qm-pillar">
            <dt>{STRINGS.paipanPillarMonth}</dt>
            <dd className={chart ? undefined : 'qm-nil'}>
              {chart ? chart.pillars.month : STRINGS.paipanInfoNil}
            </dd>
          </div>
          <div className="qm-pillar">
            <dt>{STRINGS.paipanPillarDay}</dt>
            <dd className={chart ? undefined : 'qm-nil'}>
              {chart ? chart.pillars.day : STRINGS.paipanInfoNil}
            </dd>
          </div>
          <div className={chart ? 'qm-pillar is-now' : 'qm-pillar'}>
            <dt>{STRINGS.paipanPillarHour}</dt>
            <dd className={chart ? undefined : 'qm-nil'}>
              {chart ? chart.pillars.hour : STRINGS.paipanInfoNil}
            </dd>
          </div>
        </dl>

        <div className="qm-info-tail">
          <div className="qm-ju">
            {chart ? (
              <>
                <strong data-field="ju-name">
                  {chart.dun}
                  {chart.ju.palace}局
                </strong>
                <span>
                  {chart.jieqi} {chart.yuan}
                </span>
              </>
            ) : (
              <>
                <strong className="qm-nil">{STRINGS.paipanEmptyTitle}</strong>
                <span className="qm-ju-empty">{STRINGS.paipanEmptyPrompt}</span>
              </>
            )}
          </div>

          <dl className="qm-keys">
            <div className="qm-key">
              <dt>{STRINGS.paipanSummaryXunshou}</dt>
              <dd className={chart ? undefined : 'qm-nil'}>
                {chart ? chart.xunshou : STRINGS.paipanInfoNil}
              </dd>
            </div>
            <div
              className="qm-key is-zhifu"
              title={
                chart
                  ? STRINGS.paipanTooltipZhifuSummary(chart.zhifu.star, chart.zhifu.palace)
                  : undefined
              }
            >
              <dt>{STRINGS.paipanSummaryZhifu}</dt>
              <dd className={chart ? undefined : 'qm-nil'}>
                {chart ? chart.zhifu.star : STRINGS.paipanInfoNil}
              </dd>
            </div>
            <div
              className="qm-key is-zhishi"
              title={
                chart
                  ? STRINGS.paipanTooltipZhishiSummary(chart.zhishi.door, chart.zhishi.palace)
                  : undefined
              }
            >
              <dt>{STRINGS.paipanSummaryZhishi}</dt>
              <dd className={chart ? undefined : 'qm-nil'}>
                {chart ? formatDoorName(chart.zhishi.door) : STRINGS.paipanInfoNil}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="qm-board-stage">
        <div
          className="qm-board"
          role="region"
          aria-label={STRINGS.paipanBoardAria}
          data-empty={chart ? undefined : 'true'}
        >
          {PALACE_GRID_ORDER.map((num) => {
            const palace = byNumber?.get(num)
            if (!chart || !palace) {
              return (
                <EmptyPalaceCell
                  key={num}
                  number={num}
                  name={PALACE_NAMES_BY_NUMBER[num]}
                />
              )
            }
            return (
              <PalaceCell
                key={palace.number}
                palace={palace}
                isZhifu={palace.palace === chart.zhifu.palace}
              />
            )
          })}
        </div>

        {hasOverlayNotice && (
          <div className="qm-board-notices">
            {error && (
              <div className="qm-board-notice is-down" role="alert">
                <span>{error}</span>
                {onDismissError && (
                  <button
                    type="button"
                    className="qm-notice-close"
                    aria-label={STRINGS.paipanDismissNotice}
                    onClick={onDismissError}
                  >
                    ×
                  </button>
                )}
              </div>
            )}

            {lunarNotice && (
              <div className="qm-board-notice is-accent" role="status">
                <span>{lunarNotice}</span>
                {onDismissLunarNotice && (
                  <button
                    type="button"
                    className="qm-notice-close"
                    aria-label={STRINGS.paipanDismissNotice}
                    onClick={onDismissLunarNotice}
                  >
                    ×
                  </button>
                )}
              </div>
            )}

            {stale && (
              <div className="qm-board-notice is-warn" role="status">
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
          </div>
        )}
      </div>

      <div className="qm-foot-row">
        {/* Flex-wrap clips wrapped items from the end first: zodiac -> solar -> lunar. */}
        <div
          className={hasEcho ? 'qm-echo' : 'qm-echo is-empty'}
          aria-hidden={!hasEcho || undefined}
        >
          {chart?.lunar?.text && (
            <span className="qm-echo-lunar">
              {STRINGS.paipanSummaryLunar} <b>{chart.lunar.text}</b>
            </span>
          )}
          {solarEcho && (
            <span className="qm-echo-solar">
              {STRINGS.paipanSummarySolar} <b>{solarEcho}</b>
            </span>
          )}
          {zodiacLine && (
            <span className="qm-echo-zodiac">
              <b>{zodiacLine}</b>
            </span>
          )}
        </div>

        <div className="qm-legend" aria-label={STRINGS.paipanLegendAria}>
          <span className="is-god">{STRINGS.paipanLegendGod}</span>
          <span className="is-star">{STRINGS.paipanLegendStar}</span>
          <span className="is-heaven">{STRINGS.paipanLegendHeaven}</span>
          <span className="is-earth">{STRINGS.paipanLegendEarth}</span>
          <span className="is-door">{STRINGS.paipanLegendDoor}</span>
        </div>

        {footerEnd}
      </div>
    </div>
  )
}
