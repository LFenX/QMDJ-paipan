import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import type { LunarMonthOption, LunarYearResponse, PaipanChart } from '../api/types'
import { FilterSelect } from '../components/FilterSelect'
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
}

export function PaipanPage({ api }: PaipanPageProps) {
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

  const selectedLunarMonth = useMemo(() => {
    if (!lunarYearData || !lunar.monthKey) return null
    return (
      lunarYearData.months.find((m) => monthKeyOf(m.month, m.is_leap_month) === lunar.monthKey) ??
      null
    )
  }, [lunar.monthKey, lunarYearData])

  const lunarDayCount = selectedLunarMonth?.days ?? 30

  const currentInputKey = useMemo(() => {
    if (mode === 'solar') return JSON.stringify({ mode, solar })
    if (mode === 'lunar') return JSON.stringify({ mode, lunar })
    return JSON.stringify({ mode, ganzhi })
  }, [ganzhi, lunar, mode, solar])

  const isStale = chart !== null && submittedKey !== null && currentInputKey !== submittedKey

  const runPaipan = useCallback(async () => {
    if (submitting || loadingLunar) return
    setError('')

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

  const nowButtonDisabled =
    loadingNow || submitting || (mode === 'ganzhi' && !ganzhiNowAvailable)

  return (
    <section className="qm-page qm-paipan-page" aria-labelledby="paipan-page-title">
      <h1 id="paipan-page-title" className="qm-sr-only">
        {STRINGS.paipanPageTitle}
      </h1>

      <form className="qm-card qm-input-card" onSubmit={handleSubmit} noValidate>
        <div className="qm-input-toolbar">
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

          <div className="qm-input-actions">
            <button
              type="button"
              className="qm-btn small"
              disabled={nowButtonDisabled}
              title={
                mode === 'ganzhi' && !ganzhiNowAvailable
                  ? STRINGS.paipanBtnNowGanzhiDisabled
                  : undefined
              }
              onClick={() => void applyNowToMode(mode)}
            >
              <Glyph name="compass" size={14} />
              <span>{loadingNow ? STRINGS.paipanBtnNowLoading : STRINGS.paipanBtnNow}</span>
            </button>

            <button
              type="button"
              className="qm-btn small"
              disabled={submitting}
              onClick={handleClear}
            >
              {STRINGS.paipanBtnClear}
            </button>

            <button
              type="submit"
              className="qm-btn small primary"
              disabled={submitting || loadingLunar}
            >
              {submitting ? STRINGS.paipanBtnSubmitting : STRINGS.paipanBtnSubmit}
            </button>
          </div>
        </div>

        {mode === 'solar' && (
          <div className="qm-fields-row">
            <div className="qm-field-group">
              <label htmlFor="qm-solar-year">{STRINGS.paipanFieldYear}</label>
              <select
                id="qm-solar-year"
                className="qm-input"
                value={solar.year}
                onChange={(e) => handleSolarYearOrMonthChange({ year: e.target.value })}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {YEAR_OPTIONS.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}年
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-solar-month">{STRINGS.paipanFieldMonth}</label>
              <select
                id="qm-solar-month"
                className="qm-input"
                value={solar.month}
                onChange={(e) => handleSolarYearOrMonthChange({ month: e.target.value })}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {SOLAR_MONTH_OPTIONS.map((m) => (
                  <option key={m} value={String(m)}>
                    {m}月
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-solar-day">{STRINGS.paipanFieldDay}</label>
              <select
                id="qm-solar-day"
                className="qm-input"
                value={solar.day}
                onChange={(e) => {
                  setError('')
                  setSolar((prev) => ({ ...prev, day: e.target.value }))
                }}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {Array.from({ length: solarDayCount }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={String(d)}>
                    {d}日
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-solar-hour">{STRINGS.paipanFieldHour}</label>
              <select
                id="qm-solar-hour"
                className="qm-input"
                value={solar.hour}
                onChange={(e) => {
                  setError('')
                  setSolar((prev) => ({ ...prev, hour: e.target.value }))
                }}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {HOUR_OPTIONS.map((h) => (
                  <option key={h} value={String(h)}>
                    {pad2(h)}时
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-solar-minute">{STRINGS.paipanFieldMinute}</label>
              <select
                id="qm-solar-minute"
                className="qm-input"
                value={solar.minute}
                onChange={(e) => {
                  setError('')
                  setSolar((prev) => ({ ...prev, minute: e.target.value }))
                }}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {MINUTE_OPTIONS.map((m) => (
                  <option key={m} value={String(m)}>
                    {pad2(m)}分
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {mode === 'lunar' && (
          <div className="qm-fields-row">
            <div className="qm-field-group">
              <label htmlFor="qm-lunar-year">{STRINGS.paipanFieldYear}</label>
              <select
                id="qm-lunar-year"
                className="qm-input"
                value={lunar.year}
                onChange={(e) => void handleLunarYearChange(e.target.value)}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {YEAR_OPTIONS.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}年
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-lunar-month">{STRINGS.paipanFieldMonth}</label>
              <select
                id="qm-lunar-month"
                className="qm-input"
                value={lunar.monthKey}
                disabled={loadingLunar || !lunarYearData}
                onChange={(e) => handleLunarMonthChange(e.target.value)}
              >
                <option value="">
                  {loadingLunar ? STRINGS.paipanLunarLoading : STRINGS.paipanSelectPlaceholder}
                </option>
                {lunarYearData?.months.map((m) => {
                  const key = monthKeyOf(m.month, m.is_leap_month)
                  return (
                    <option key={key} value={key}>
                      {m.name}
                    </option>
                  )
                })}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-lunar-day">{STRINGS.paipanFieldDay}</label>
              <select
                id="qm-lunar-day"
                className="qm-input"
                value={lunar.day}
                disabled={loadingLunar || !selectedLunarMonth}
                onChange={(e) => {
                  setError('')
                  setLunar((prev) => ({ ...prev, day: e.target.value }))
                }}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {Array.from({ length: lunarDayCount }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={String(d)}>
                    {LUNAR_DAY_NAMES[d - 1]}
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-lunar-hour">{STRINGS.paipanFieldHour}</label>
              <select
                id="qm-lunar-hour"
                className="qm-input"
                value={lunar.hour}
                onChange={(e) => {
                  setError('')
                  setLunar((prev) => ({ ...prev, hour: e.target.value }))
                }}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {HOUR_OPTIONS.map((h) => (
                  <option key={h} value={String(h)}>
                    {pad2(h)}时
                  </option>
                ))}
              </select>
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-lunar-minute">{STRINGS.paipanFieldMinute}</label>
              <select
                id="qm-lunar-minute"
                className="qm-input"
                value={lunar.minute}
                onChange={(e) => {
                  setError('')
                  setLunar((prev) => ({ ...prev, minute: e.target.value }))
                }}
              >
                <option value="">{STRINGS.paipanSelectPlaceholder}</option>
                {MINUTE_OPTIONS.map((m) => (
                  <option key={m} value={String(m)}>
                    {pad2(m)}分
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {mode === 'ganzhi' && (
          <div className="qm-fields-row">
            <div className="qm-field-group">
              <label htmlFor="qm-gz-year">{STRINGS.paipanFieldYearPillar}</label>
              <FilterSelect
                id="qm-gz-year"
                label={STRINGS.paipanFieldYearPillar}
                value={ganzhi.year}
                options={SIXTY_JIAZI}
                placeholder={STRINGS.paipanGanzhiPlaceholder}
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, year: val }))
                }}
              />
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-gz-month">{STRINGS.paipanFieldMonthPillar}</label>
              <FilterSelect
                id="qm-gz-month"
                label={STRINGS.paipanFieldMonthPillar}
                value={ganzhi.month}
                options={SIXTY_JIAZI}
                placeholder={STRINGS.paipanGanzhiPlaceholder}
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, month: val }))
                }}
              />
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-gz-day">{STRINGS.paipanFieldDayPillar}</label>
              <FilterSelect
                id="qm-gz-day"
                label={STRINGS.paipanFieldDayPillar}
                value={ganzhi.day}
                options={SIXTY_JIAZI}
                placeholder={STRINGS.paipanGanzhiPlaceholder}
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, day: val }))
                }}
              />
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-gz-hour">{STRINGS.paipanFieldHourPillar}</label>
              <FilterSelect
                id="qm-gz-hour"
                label={STRINGS.paipanFieldHourPillar}
                value={ganzhi.hour}
                options={SIXTY_JIAZI}
                placeholder={STRINGS.paipanGanzhiPlaceholder}
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, hour: val }))
                }}
              />
            </div>

            <div className="qm-field-group">
              <label htmlFor="qm-gz-jieqi">{STRINGS.paipanFieldJieqi}</label>
              <FilterSelect
                id="qm-gz-jieqi"
                label={STRINGS.paipanFieldJieqi}
                value={ganzhi.jieqi}
                options={SOLAR_TERMS}
                placeholder={STRINGS.paipanGanzhiPlaceholder}
                onChange={(val) => {
                  setError('')
                  setGanzhi((prev) => ({ ...prev, jieqi: val }))
                }}
              />
            </div>
          </div>
        )}

        {lunarNotice && mode === 'lunar' && (
          <p className="qm-note qm-input-feedback" data-tone="accent" role="status">
            <span>{lunarNotice}</span>
          </p>
        )}

        {error && (
          <p className="qm-note qm-input-feedback" data-tone="down" role="alert">
            <span>{error}</span>
          </p>
        )}
      </form>

      {chart ? (
        <PaipanBoard
          chart={chart}
          stale={isStale}
          submitting={submitting}
          onRefreshStale={() => void runPaipan()}
        />
      ) : (
        <div className="qm-card qm-empty-board">
          <div className="qm-placeholder-head">
            <span className="qm-placeholder-icon" aria-hidden="true">
              <Glyph name="grid" size={18} />
            </span>
            <h2 className="qm-h2">{STRINGS.paipanEmptyTitle}</h2>
          </div>
          <p className="qm-placeholder-body">{STRINGS.paipanEmptyDesc}</p>
        </div>
      )}
    </section>
  )
}
