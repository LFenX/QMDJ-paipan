/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { AppPlatform, LunarMonthOption, LunarYearResponse, PaipanChart } from '../api/types'
import { ApiServiceControl } from '../components/ApiServiceControl'
import { FilterSelect, useIsCompactPaipan } from '../components/FilterSelect'
import type { FilterSelectOption } from '../components/FilterSelect'
import { Glyph } from '../components/Glyph'
import { PaipanBoard } from '../components/PaipanBoard'
import {
  HOUR_OPTIONS,
  LUNAR_DAY_NAMES,
  MINUTE_OPTIONS,
  SIXTY_JIAZI,
  SOLAR_MONTH_OPTIONS,
  SOLAR_TERMS,
  YEAR_OPTIONS,
  daysInSolarMonth,
  hourToShichen,
  pad2,
} from '../paipan/constants'
import { STRINGS } from '../strings'

export type InputMode = 'solar' | 'lunar' | 'ganzhi'

interface SolarFormState {
  year: string
  month: string
  day: string
  hour: string
  minute: string
}

interface LunarFormState {
  year: string
  monthKey: string
  day: string
  hour: string
  minute: string
}

interface GanzhiFormState {
  year: string
  month: string
  day: string
  hour: string
  jieqi: string
}

const EMPTY_SOLAR: SolarFormState = { year: '', month: '', day: '', hour: '', minute: '' }
const EMPTY_LUNAR: LunarFormState = { year: '', monthKey: '', day: '', hour: '', minute: '' }
const EMPTY_GANZHI: GanzhiFormState = { year: '', month: '', day: '', hour: '', jieqi: '' }

const YEAR_SELECT_OPTIONS: readonly FilterSelectOption[] = YEAR_OPTIONS.map((y) => ({
  value: String(y),
  label: String(y),
  keywords: [`${y}年`],
}))

const SOLAR_MONTH_SELECT_OPTIONS: readonly FilterSelectOption[] = SOLAR_MONTH_OPTIONS.map((m) => ({
  value: String(m),
  label: String(m),
  keywords: [pad2(m), `${m}月`],
}))

const HOUR_SELECT_OPTIONS: readonly FilterSelectOption[] = HOUR_OPTIONS.map((h) => ({
  value: String(h),
  label: String(h),
  keywords: [pad2(h), `${h}时`, `${pad2(h)}时`],
}))

const MINUTE_SELECT_OPTIONS: readonly FilterSelectOption[] = MINUTE_OPTIONS.map((m) => ({
  value: String(m),
  label: String(m),
  keywords: [pad2(m), `${m}分`, `${pad2(m)}分`],
}))

function monthKeyOf(month: number, isLeapMonth: boolean): string {
  return `${month}:${isLeapMonth ? '1' : '0'}`
}

function parseMonthKey(key: string): { month: number; isLeapMonth: boolean } | null {
  if (!key) return null
  const [monthPart, leapPart] = key.split(':')
  const month = Number(monthPart)
  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  return { month, isLeapMonth: leapPart === '1' }
}

export interface PaipanPageProps {
  api: ApiClient
  active?: boolean
  platform?: AppPlatform
  onOpenSettings?: () => void
  onRequireSignIn?: () => void
}

export function PaipanPage({
  api,
  active = true,
  platform = 'windows',
  onOpenSettings,
  onRequireSignIn,
}: PaipanPageProps) {
  const [mode, setMode] = useState<InputMode>('solar')
  const [solar, setSolar] = useState<SolarFormState>(EMPTY_SOLAR)
  const [lunar, setLunar] = useState<LunarFormState>(EMPTY_LUNAR)
  const [ganzhi, setGanzhi] = useState<GanzhiFormState>(EMPTY_GANZHI)

  const [lunarYearData, setLunarYearData] = useState<LunarYearResponse | null>(null)
  const [loadingLunar, setLoadingLunar] = useState(false)
  const [lunarNotice, setLunarNotice] = useState('')
  const [ganzhiNowAvailable, setGanzhiNowAvailable] = useState(true)

  const [loadingNow, setLoadingNow] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [chart, setChart] = useState<PaipanChart | null>(null)
  const [submittedKey, setSubmittedKey] = useState<string | null>(null)

  const lunarCacheRef = useRef<Map<number, LunarYearResponse>>(new Map())
  const lunarSeqRef = useRef(0)
  const fetchingLunarYearRef = useRef<number | null>(null)

  const fetchLunarYear = useCallback(
    async (year: number): Promise<LunarYearResponse> => {
      const cached = lunarCacheRef.current.get(year)
      if (cached) return cached
      const data = await api.getLunarYear(year)
      lunarCacheRef.current.set(year, data)
      return data
    },
    [api],
  )

  const applyNowToMode = useCallback(
    async (targetMode: InputMode, silentErrors = false) => {
      setLoadingNow(true)
      if (!silentErrors) {
        setError('')
        setLunarNotice('')
      }
      try {
        const now = await api.getNow()
        setGanzhiNowAvailable(Boolean(now.ganzhi))

        if (targetMode === 'solar') {
          setSolar({
            year: String(now.solar.year),
            month: String(now.solar.month),
            day: String(now.solar.day),
            hour: String(now.solar.hour),
            minute: String(now.solar.minute),
          })
          return
        }

        if (targetMode === 'lunar') {
          const seq = ++lunarSeqRef.current
          setLoadingLunar(true)
          try {
            const yearData = await fetchLunarYear(now.lunar.year)
            if (seq !== lunarSeqRef.current) return
            setLunarYearData(yearData)
            setLunar({
              year: String(now.lunar.year),
              monthKey: monthKeyOf(now.lunar.month, now.lunar.is_leap_month),
              day: String(now.lunar.day),
              hour: String(now.lunar.hour),
              minute: String(now.lunar.minute),
            })
          } finally {
            if (seq === lunarSeqRef.current) setLoadingLunar(false)
          }
          return
        }

        if (now.ganzhi) {
          setGanzhi({
            year: now.ganzhi.year,
            month: now.ganzhi.month,
            day: now.ganzhi.day,
            hour: now.ganzhi.hour,
            jieqi: now.ganzhi.jieqi,
          })
        }
      } catch (err) {
        if (!silentErrors && !(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
          setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
        }
      } finally {
        setLoadingNow(false)
      }
    },
    [api, fetchLunarYear],
  )

  // Prefill current time from the backend on initial entry without computing dates locally.
  useEffect(() => {
    let active = true
    api
      .getNow()
      .then((now) => {
        if (!active) return
        setGanzhiNowAvailable(Boolean(now.ganzhi))
        setSolar({
          year: String(now.solar.year),
          month: String(now.solar.month),
          day: String(now.solar.day),
          hour: String(now.solar.hour),
          minute: String(now.solar.minute),
        })
        setLunar({
          year: String(now.lunar.year),
          monthKey: monthKeyOf(now.lunar.month, now.lunar.is_leap_month),
          day: String(now.lunar.day),
          hour: String(now.lunar.hour),
          minute: String(now.lunar.minute),
        })
        if (now.ganzhi) {
          setGanzhi({
            year: now.ganzhi.year,
            month: now.ganzhi.month,
            day: now.ganzhi.day,
            hour: now.ganzhi.hour,
            jieqi: now.ganzhi.jieqi,
          })
        }
      })
      .catch(() => {
        // Leave inputs ready for manual selection or explicit retry.
      })
    return () => {
      active = false
    }
  }, [api])

  // Load lunar month list whenever lunar mode is active and the selected year is not yet loaded.
  useEffect(() => {
    if (mode !== 'lunar' || !lunar.year) return
    const yearNum = Number(lunar.year)
    if (!Number.isInteger(yearNum) || lunarYearData?.year === yearNum) return
    if (fetchingLunarYearRef.current === yearNum) return

    const seq = ++lunarSeqRef.current
    fetchingLunarYearRef.current = yearNum
    setLoadingLunar(true)
    fetchLunarYear(yearNum)
      .then((data) => {
        if (seq !== lunarSeqRef.current) return
        setLunarYearData(data)
      })
      .catch((err: unknown) => {
        if (seq !== lunarSeqRef.current) return
        if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
          setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
        }
      })
      .finally(() => {
        if (seq === lunarSeqRef.current) {
          fetchingLunarYearRef.current = null
          setLoadingLunar(false)
        }
      })
  }, [fetchLunarYear, lunar.year, lunarYearData?.year, mode])

  const handleSolarYearOrMonthChange = (patch: Partial<SolarFormState>) => {
    setError('')
    setSolar((prev) => {
      const next = { ...prev, ...patch }
      if (next.year && next.month && next.day) {
        const maxDays = daysInSolarMonth(Number(next.year), Number(next.month))
        if (Number(next.day) > maxDays) {
          next.day = String(maxDays)
        }
      }
      return next
    })
  }

  const handleLunarYearChange = async (nextYearStr: string) => {
    setError('')
    setLunarNotice('')
    if (!nextYearStr) {
      setLunar((prev) => ({ ...prev, year: '', monthKey: '', day: '' }))
      setLunarYearData(null)
      return
    }

    const nextYear = Number(nextYearStr)
    const prevParsed = parseMonthKey(lunar.monthKey)
    const prevMonthObj = lunarYearData?.months.find(
      (m) => monthKeyOf(m.month, m.is_leap_month) === lunar.monthKey,
    )

    const seq = ++lunarSeqRef.current
    fetchingLunarYearRef.current = nextYear
    setLunar((prev) => ({ ...prev, year: nextYearStr }))
    setLoadingLunar(true)

    try {
      const nextData = await fetchLunarYear(nextYear)
      if (seq !== lunarSeqRef.current) return
      setLunarYearData(nextData)

      let targetOption: LunarMonthOption | undefined
      let notice = ''

      if (prevParsed) {
        targetOption = nextData.months.find(
          (m) => m.month === prevParsed.month && m.is_leap_month === prevParsed.isLeapMonth,
        )
        if (!targetOption && prevParsed.isLeapMonth) {
          targetOption = nextData.months.find(
            (m) => m.month === prevParsed.month && !m.is_leap_month,
          )
          if (targetOption) {
            const leapName = prevMonthObj?.name || `闰${targetOption.name}`
            notice = STRINGS.paipanLeapFallback(nextYear, leapName, targetOption.name)
          }
        }
      }
      if (!targetOption) {
        targetOption = nextData.months[0]
      }

      const nextMonthKey = targetOption
        ? monthKeyOf(targetOption.month, targetOption.is_leap_month)
        : ''
      const maxDays = targetOption?.days ?? 30

      setLunarNotice(notice)
      setLunar((prev) => ({
        ...prev,
        year: nextYearStr,
        monthKey: nextMonthKey,
        day: prev.day && Number(prev.day) > maxDays ? String(maxDays) : prev.day,
      }))
    } catch (err) {
      if (seq !== lunarSeqRef.current) return
      if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
        setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      }
    } finally {
      if (seq === lunarSeqRef.current) {
        fetchingLunarYearRef.current = null
        setLoadingLunar(false)
      }
    }
  }

  const handleLunarMonthChange = (nextMonthKey: string) => {
    setError('')
    setLunarNotice('')
    const option = lunarYearData?.months.find(
      (m) => monthKeyOf(m.month, m.is_leap_month) === nextMonthKey,
    )
    setLunar((prev) => {
      const maxDays = option?.days ?? 30
      const nextDay = prev.day && Number(prev.day) > maxDays ? String(maxDays) : prev.day
      return { ...prev, monthKey: nextMonthKey, day: nextDay }
    })
  }

  const solarDayCount = useMemo(() => {
    if (!solar.year || !solar.month) return 31
    return daysInSolarMonth(Number(solar.year), Number(solar.month))
  }, [solar.month, solar.year])

  const solarDayOptions = useMemo<readonly FilterSelectOption[]>(
    () =>
      Array.from({ length: solarDayCount }, (_, i) => {
        const d = i + 1
        return { value: String(d), label: String(d), keywords: [pad2(d), `${d}日`] }
      }),
    [solarDayCount],
  )

  const selectedLunarMonth = useMemo(() => {
    if (!lunarYearData || !lunar.monthKey) return null
    return (
      lunarYearData.months.find((m) => monthKeyOf(m.month, m.is_leap_month) === lunar.monthKey) ??
      null
    )
  }, [lunar.monthKey, lunarYearData])

  const lunarMonthOptions = useMemo<readonly FilterSelectOption[]>(
    () =>
      lunarYearData?.months.map((m) => ({
        value: monthKeyOf(m.month, m.is_leap_month),
        // Right-side unit label already displays "月"; strip trailing "月" to avoid "六月 月".
        label: m.name.replace(/月$/, ''),
        keywords: m.is_leap_month
          ? [m.name, `闰${m.month}`, `闰${m.month}月`]
          : [m.name, String(m.month), `${m.month}月`],
      })) ?? [],
    [lunarYearData],
  )

  const lunarDayCount = selectedLunarMonth?.days ?? 30

  const lunarDayOptions = useMemo<readonly FilterSelectOption[]>(
    () =>
      Array.from({ length: lunarDayCount }, (_, i) => {
        const d = i + 1
        return {
          value: String(d),
          label: LUNAR_DAY_NAMES[i],
          keywords: [String(d), pad2(d)],
        }
      }),
    [lunarDayCount],
  )

  const currentInputKey = useMemo(() => {
    if (mode === 'solar') return JSON.stringify({ mode, solar })
    if (mode === 'lunar') return JSON.stringify({ mode, lunar })
    return JSON.stringify({ mode, ganzhi })
  }, [ganzhi, lunar, mode, solar])

  const isStale = chart !== null && submittedKey !== null && currentInputKey !== submittedKey

  const runPaipan = useCallback(async () => {
    if (submitting || loadingLunar) return
    setError('')
    setLunarNotice('')

    const snapshotKey = currentInputKey

    if (mode === 'solar') {
      if (!solar.year || !solar.month || !solar.day || solar.hour === '' || solar.minute === '') {
        setError(STRINGS.paipanIncompleteInput)
        return
      }
      setSubmitting(true)
      try {
        const result = await api.paipanSolar({
          year: Number(solar.year),
          month: Number(solar.month),
          day: Number(solar.day),
          hour: Number(solar.hour),
          minute: Number(solar.minute),
        })
        setChart(result)
        setSubmittedKey(snapshotKey)
      } catch (err) {
        if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
          setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
        }
      } finally {
        setSubmitting(false)
      }
      return
    }

    if (mode === 'lunar') {
      const parsedMonth = parseMonthKey(lunar.monthKey)
      if (!lunar.year || !parsedMonth || !lunar.day || lunar.hour === '' || lunar.minute === '') {
        setError(STRINGS.paipanIncompleteInput)
        return
      }
      setSubmitting(true)
      try {
        const result = await api.paipanLunar({
          year: Number(lunar.year),
          month: parsedMonth.month,
          day: Number(lunar.day),
          is_leap_month: parsedMonth.isLeapMonth,
          hour: Number(lunar.hour),
          minute: Number(lunar.minute),
        })
        setChart(result)
        setSubmittedKey(snapshotKey)
      } catch (err) {
        if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
          setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
        }
      } finally {
        setSubmitting(false)
      }
      return
    }

    const trimmed = {
      year: ganzhi.year.trim(),
      month: ganzhi.month.trim(),
      day: ganzhi.day.trim(),
      hour: ganzhi.hour.trim(),
      jieqi: ganzhi.jieqi.trim(),
    }
    if (!trimmed.year || !trimmed.month || !trimmed.day || !trimmed.hour || !trimmed.jieqi) {
      setError(STRINGS.paipanIncompleteInput)
      return
    }
    setSubmitting(true)
    try {
      const result = await api.paipanGanzhi(trimmed)
      setChart(result)
      setSubmittedKey(snapshotKey)
    } catch (err) {
      if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
        setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
      }
    } finally {
      setSubmitting(false)
    }
  }, [api, currentInputKey, ganzhi, loadingLunar, lunar, mode, solar, submitting])

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void runPaipan()
  }

  const handleClear = () => {
    setError('')
    setLunarNotice('')
    setChart(null)
    setSubmittedKey(null)
    if (mode === 'solar') {
      setSolar(EMPTY_SOLAR)
    } else if (mode === 'lunar') {
      setLunar(EMPTY_LUNAR)
      setLunarYearData(null)
    } else {
      setGanzhi(EMPTY_GANZHI)
    }
  }

  const isCompact = useIsCompactPaipan()
  const nowButtonDisabled =
    loadingNow || submitting || (mode === 'ganzhi' && !ganzhiNowAvailable)
  const shichen =
    mode === 'solar'
      ? hourToShichen(solar.hour)
      : mode === 'lunar'
        ? hourToShichen(lunar.hour)
        : null

  const segsClass =
    mode === 'lunar'
      ? 'qm-segs is-lunar'
      : mode === 'ganzhi'
        ? 'qm-segs is-gz'
        : 'qm-segs'

  return (
    <section className="qm-paipan-page" aria-labelledby="paipan-page-title">
      <h1 id="paipan-page-title" className="qm-sr-only">
        {STRINGS.paipanPageTitle}
      </h1>

      <form className="qm-paipan-form" onSubmit={handleSubmit} noValidate>
        <div className="qm-tools">
          <div className="qm-mode-tabs" role="tablist" aria-label={STRINGS.paipanModesAria}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'solar'}
              onClick={() => {
                setMode('solar')
                setError('')
              }}
            >
              {STRINGS.paipanModeSolar}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'lunar'}
              onClick={() => {
                setMode('lunar')
                setError('')
              }}
            >
              {STRINGS.paipanModeLunar}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'ganzhi'}
              onClick={() => {
                setMode('ganzhi')
                setError('')
              }}
            >
              {STRINGS.paipanModeGanzhi}
            </button>
          </div>

          {!isCompact && (
            <div className="qm-tool-actions">
              <button
                type="button"
                className="qm-quiet-btn"
                disabled={nowButtonDisabled}
                title={
                  mode === 'ganzhi' && !ganzhiNowAvailable
                    ? STRINGS.paipanBtnNowGanzhiDisabled
                    : undefined
                }
                onClick={() => void applyNowToMode(mode)}
              >
                <Glyph name="clock" size={15} />
                <span>{loadingNow ? STRINGS.paipanBtnNowLoading : STRINGS.paipanBtnNow}</span>
              </button>

              <button
                type="button"
                className="qm-quiet-btn"
                disabled={submitting}
                onClick={handleClear}
              >
                {STRINGS.paipanBtnClear}
              </button>
            </div>
          )}
        </div>

        <div className="qm-input-bar" data-mode={mode}>
          {mode === 'solar' && (
            <div className={segsClass} data-mode="solar">
              <FilterSelect
                id="qm-solar-year"
                segmentClass="is-y"
                label={STRINGS.paipanFieldYear}
                unit={STRINGS.paipanFieldYear}
                value={solar.year}
                options={YEAR_SELECT_OPTIONS}
                onChange={(val) => handleSolarYearOrMonthChange({ year: val })}
              />
              <FilterSelect
                id="qm-solar-month"
                segmentClass="is-m"
                label={STRINGS.paipanFieldMonth}
                unit={STRINGS.paipanFieldMonth}
                value={solar.month}
                options={SOLAR_MONTH_SELECT_OPTIONS}
                onChange={(val) => handleSolarYearOrMonthChange({ month: val })}
              />
              <FilterSelect
                id="qm-solar-day"
                segmentClass="is-d"
                label={STRINGS.paipanFieldDay}
                unit={STRINGS.paipanFieldDay}
                value={solar.day}
                options={solarDayOptions}
                onChange={(val) => {
                  setError('')
                  setSolar((prev) => ({ ...prev, day: val }))
                }}
              />
              {isCompact ? (
                <span className="qm-seg-brk" aria-hidden="true" />
              ) : (
                <span className="qm-seg-cut" aria-hidden="true" />
              )}
              <FilterSelect
                id="qm-solar-hour"
                segmentClass="is-h"
                mobileArrows
                label={STRINGS.paipanFieldHour}
                unit={STRINGS.paipanFieldHour}
                value={solar.hour}
                options={HOUR_SELECT_OPTIONS}
                onChange={(val) => {
                  setError('')
                  setSolar((prev) => ({ ...prev, hour: val }))
                }}
              />
              {isCompact && <span className="qm-seg-cut" aria-hidden="true" />}
              <FilterSelect
                id="qm-solar-minute"
                segmentClass="is-n"
                mobileArrows
                label={STRINGS.paipanFieldMinute}
                unit={STRINGS.paipanFieldMinute}
                value={solar.minute}
                options={MINUTE_SELECT_OPTIONS}
                onChange={(val) => {
                  setError('')
                  setSolar((prev) => ({ ...prev, minute: val }))
                }}
              />
              {isCompact && shichen && (
                <span className="qm-shichen" aria-label={STRINGS.paipanShichenAria(shichen)}>
                  {shichen}
                </span>
              )}
            </div>
          )}

          {mode === 'lunar' && (
            <div className={segsClass} data-mode="lunar">
              <FilterSelect
                id="qm-lunar-year"
                segmentClass="is-y"
                label={STRINGS.paipanFieldYear}
                unit={STRINGS.paipanFieldYear}
                value={lunar.year}
                options={YEAR_SELECT_OPTIONS}
                onChange={(val) => void handleLunarYearChange(val)}
              />
              <FilterSelect
                id="qm-lunar-month"
                segmentClass="is-m"
                label={STRINGS.paipanFieldMonth}
                unit={STRINGS.paipanFieldMonth}
                value={lunar.monthKey}
                options={lunarMonthOptions}
                placeholder={loadingLunar ? STRINGS.paipanLunarLoading : STRINGS.paipanSelectPlaceholder}
                disabled={loadingLunar || !lunarYearData}
                onChange={handleLunarMonthChange}
              />
              <FilterSelect
                id="qm-lunar-day"
                segmentClass="is-d"
                label={STRINGS.paipanFieldDay}
                unit={STRINGS.paipanFieldDay}
                value={lunar.day}
                options={lunarDayOptions}
                disabled={loadingLunar || !selectedLunarMonth}
                onChange={(val) => {
                  setError('')
                  setLunar((prev) => ({ ...prev, day: val }))
                }}
              />
              {isCompact ? (
                <span className="qm-seg-brk" aria-hidden="true" />
              ) : (
                <span className="qm-seg-cut" aria-hidden="true" />
              )}
              <FilterSelect
                id="qm-lunar-hour"
                segmentClass="is-h"
                mobileArrows
                label={STRINGS.paipanFieldHour}
                unit={STRINGS.paipanFieldHour}
                value={lunar.hour}
                options={HOUR_SELECT_OPTIONS}
                onChange={(val) => {
                  setError('')
                  setLunar((prev) => ({ ...prev, hour: val }))
                }}
              />
              {isCompact && <span className="qm-seg-cut" aria-hidden="true" />}
              <FilterSelect
                id="qm-lunar-minute"
                segmentClass="is-n"
                mobileArrows
                label={STRINGS.paipanFieldMinute}
                unit={STRINGS.paipanFieldMinute}
                value={lunar.minute}
                options={MINUTE_SELECT_OPTIONS}
                onChange={(val) => {
                  setError('')
                  setLunar((prev) => ({ ...prev, minute: val }))
                }}
              />
              {isCompact && shichen && (
                <span className="qm-shichen" aria-label={STRINGS.paipanShichenAria(shichen)}>
                  {shichen}
                </span>
              )}
            </div>
          )}

          {mode === 'ganzhi' && (
            <div className={segsClass} data-mode="ganzhi">
              <FilterSelect
                id="qm-gz-year"
                segmentClass="is-y"
                label={STRINGS.paipanFieldYearPillar}
                unit={STRINGS.paipanFieldYear}
                value={ganzhi.year}
                options={SIXTY_JIAZI}
                allowCustomValue
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, year: val }))
                }}
              />
              <FilterSelect
                id="qm-gz-month"
                segmentClass="is-m"
                label={STRINGS.paipanFieldMonthPillar}
                unit={STRINGS.paipanFieldMonth}
                value={ganzhi.month}
                options={SIXTY_JIAZI}
                allowCustomValue
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, month: val }))
                }}
              />
              <FilterSelect
                id="qm-gz-day"
                segmentClass="is-d"
                label={STRINGS.paipanFieldDayPillar}
                unit={STRINGS.paipanFieldDay}
                value={ganzhi.day}
                options={SIXTY_JIAZI}
                allowCustomValue
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, day: val }))
                }}
              />
              {isCompact && <span className="qm-seg-brk" aria-hidden="true" />}
              <FilterSelect
                id="qm-gz-hour"
                segmentClass="is-h"
                mobileArrows
                label={STRINGS.paipanFieldHourPillar}
                unit={STRINGS.paipanFieldHour}
                value={ganzhi.hour}
                options={SIXTY_JIAZI}
                allowCustomValue
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, hour: val }))
                }}
              />
              <span className="qm-seg-cut" aria-hidden="true" />
              <FilterSelect
                id="qm-gz-jieqi"
                segmentClass="is-n"
                mobileArrows
                label={STRINGS.paipanFieldJieqi}
                unit={STRINGS.paipanFieldJieUnit}
                value={ganzhi.jieqi}
                options={SOLAR_TERMS}
                allowCustomValue
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, jieqi: val }))
                }}
              />
            </div>
          )}

          {!isCompact && shichen && (
            <span className="qm-shichen" aria-label={STRINGS.paipanShichenAria(shichen)}>
              {shichen}
            </span>
          )}

          {!isCompact && (
            <button
              type="submit"
              className="qm-go-btn"
              disabled={submitting || loadingLunar}
            >
              {submitting ? STRINGS.paipanBtnSubmitting : STRINGS.paipanBtnSubmit}
            </button>
          )}
        </div>

        {isCompact && (
          <div className="qm-tool-actions qm-acts">
            <button
              type="button"
              className="qm-btn qm-act-btn"
              disabled={nowButtonDisabled}
              title={
                mode === 'ganzhi' && !ganzhiNowAvailable
                  ? STRINGS.paipanBtnNowGanzhiDisabled
                  : undefined
              }
              onClick={() => void applyNowToMode(mode)}
            >
              {loadingNow ? STRINGS.paipanBtnNowLoading : STRINGS.paipanBtnNow}
            </button>

            <button
              type="button"
              className="qm-btn qm-act-btn"
              disabled={submitting}
              onClick={handleClear}
            >
              {STRINGS.paipanBtnClear}
            </button>

            <button
              type="submit"
              className="qm-go-btn"
              disabled={submitting || loadingLunar}
            >
              {submitting ? STRINGS.paipanBtnSubmitting : STRINGS.paipanBtnSubmit}
            </button>
          </div>
        )}
      </form>

      <PaipanBoard
        chart={chart}
        stale={isStale}
        submitting={submitting}
        error={error}
        lunarNotice={mode === 'lunar' ? lunarNotice : ''}
        onRefreshStale={() => void runPaipan()}
        onDismissError={() => setError('')}
        onDismissLunarNotice={() => setLunarNotice('')}
        footerEnd={
          <ApiServiceControl
            api={api}
            active={active}
            platform={platform}
            onOpenSettings={onOpenSettings}
            onRequireSignIn={onRequireSignIn}
          />
        }
      />
    </section>
  )
}
