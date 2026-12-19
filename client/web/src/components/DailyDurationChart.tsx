/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { AdminUsageDay, AppPlatform } from '../api/types'
import { formatDuration } from '../licenseFormat'
import { STRINGS } from '../strings'

export interface DailyDurationChartProps {
  days: readonly AdminUsageDay[]
  platform?: AppPlatform
}

function shortDayLabel(day: string): string {
  // YYYY-MM-DD -> MM-DD
  return day.length >= 10 ? day.slice(5, 10) : day
}

function selectTickIndices(length: number): number[] {
  if (length <= 0) return []
  if (length <= 7) return Array.from({ length }, (_, i) => i)
  const ticks = 5
  const result = new Set<number>([0, length - 1])
  for (let i = 1; i < ticks - 1; i++) {
    result.add(Math.round((i * (length - 1)) / (ticks - 1)))
  }
  return Array.from(result).sort((a, b) => a - b)
}

export function DailyDurationChart({ days, platform = 'windows' }: DailyDurationChartProps) {
  const [selectedIndex, setSelectedIndex] = useState(() => (days.length > 0 ? days.length - 1 : -1))
  const barRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    setSelectedIndex(days.length > 0 ? days.length - 1 : -1)
    barRefs.current = barRefs.current.slice(0, days.length)
  }, [days])

  const maxSeconds = useMemo(
    () => days.reduce((max, item) => (item.seconds > max ? item.seconds : max), 0),
    [days],
  )

  const tickIndices = useMemo(() => selectTickIndices(days.length), [days.length])

  if (days.length === 0) {
    return (
      <div className="qm-chart-empty" role="status">
        {STRINGS.adminUsageChartEmpty}
      </div>
    )
  }

  const safeIndex = selectedIndex >= 0 && selectedIndex < days.length ? selectedIndex : days.length - 1
  const selectedDay = days[safeIndex]

  const moveFocus = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(days.length - 1, nextIdx))
    setSelectedIndex(clamped)
    barRefs.current[clamped]?.focus()
  }

  const handleBarKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveFocus(index - 1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveFocus(index + 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveFocus(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveFocus(days.length - 1)
    }
  }

  return (
    <div
      className="qm-chart"
      role="region"
      aria-label={platform === 'android' ? STRINGS.adminUsageChartAriaAndroid : STRINGS.adminUsageChartAria}
    >
      <div className="qm-chart-head">
        <span className="qm-chart-detail" role="status" aria-live="polite">
          {STRINGS.adminUsageChartDetail(
            selectedDay.day,
            formatDuration(selectedDay.seconds),
            selectedDay.users,
            selectedDay.charts,
            selectedDay.api_calls,
          )}
        </span>
        <span className="qm-chart-scale" aria-hidden="true">
          {maxSeconds > 0 ? formatDuration(maxSeconds) : '0 分'}
        </span>
      </div>

      <div className="qm-chart-plot">
        <div className="qm-chart-grid" aria-hidden="true">
          <span />
          <span />
        </div>
        <div
          className={days.length > 35 ? 'qm-chart-bars is-dense' : 'qm-chart-bars'}
          role="group"
          aria-label={STRINGS.adminUsageChartTitle}
        >
          {days.map((item, idx) => {
            const ratio = maxSeconds > 0 ? item.seconds / maxSeconds : 0
            const heightPct = item.seconds > 0 ? Math.max(4, Math.round(ratio * 100)) : 0
            const isSelected = idx === safeIndex
            return (
              <button
                key={item.day}
                ref={(el) => {
                  barRefs.current[idx] = el
                }}
                type="button"
                className={isSelected ? 'qm-chart-bar-btn is-selected' : 'qm-chart-bar-btn'}
                tabIndex={isSelected ? 0 : -1}
                aria-pressed={isSelected}
                aria-label={STRINGS.adminUsageChartBarAria(
                  item.day,
                  formatDuration(item.seconds),
                  item.users,
                  item.charts,
                  item.api_calls,
                )}
                onClick={() => setSelectedIndex(idx)}
                onMouseEnter={() => setSelectedIndex(idx)}
                onFocus={() => setSelectedIndex(idx)}
                onKeyDown={(e) => handleBarKeyDown(idx, e)}
              >
                <span
                  className={item.seconds > 0 ? 'qm-chart-bar-fill' : 'qm-chart-bar-fill is-zero'}
                  style={{ height: item.seconds > 0 ? `${heightPct}%` : '2px' }}
                />
              </button>
            )
          })}
        </div>
      </div>

      <div className="qm-chart-ticks" aria-hidden="true">
        {tickIndices.map((idx) => (
          <span key={days[idx].day}>{shortDayLabel(days[idx].day)}</span>
        ))}
      </div>
    </div>
  )
}
