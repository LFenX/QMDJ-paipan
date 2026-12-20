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
  const [pendingSubmit, setPendingSubmit] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [chart, setChart] = useState<PaipanChart | null>(null)
  const [submittedKey, setSubmittedKey] = useState<string | null>(null)

  const currentModeRef = useRef<InputMode>('solar')
  const submittingRef = useRef(false)
  const pendingSubmitRef = useRef<{ source: 'initial' | 'manual'; mode: InputMode } | null>(null)
  const initialNowPendingRef = useRef(true)
  const initialNowTouchedModesRef = useRef<Set<InputMode>>(new Set())
  const manualNowSeqRef = useRef(0)
  const manualNowTargetRef = useRef<InputMode | null>(null)
  const manualNowControllerRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const lunarCacheRef = useRef<Map<number, LunarYearResponse>>(new Map())
  const lunarSeqRef = useRef(0)
  const fetchingLunarYearRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      manualNowControllerRef.current?.abort()
    }
  }, [])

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

  const executePaipan = useCallback(
    async (
      targetMode: InputMode,
      values: { solar: SolarFormState; lunar: LunarFormState; ganzhi: GanzhiFormState },
    ) => {
      if (submittingRef.current) return
      setError('')
      setLunarNotice('')

      const snapshotKey =
        targetMode === 'solar'
          ? JSON.stringify({ mode: targetMode, solar: values.solar })
          : targetMode === 'lunar'
            ? JSON.stringify({ mode: targetMode, lunar: values.lunar })
            : JSON.stringify({ mode: targetMode, ganzhi: values.ganzhi })

      if (targetMode === 'solar') {
        const s = values.solar
        if (!s.year || !s.month || !s.day || s.hour === '' || s.minute === '') {
          setPendingSubmit(false)
          setError(STRINGS.paipanIncompleteInput)
          return
        }
        submittingRef.current = true
        setSubmitting(true)
        setPendingSubmit(false)
        try {
          const result = await api.paipanSolar({
            year: Number(s.year),
            month: Number(s.month),
            day: Number(s.day),
            hour: Number(s.hour),
            minute: Number(s.minute),
          })
          if (!mountedRef.current) return
          setChart(result)
          setSubmittedKey(snapshotKey)
        } catch (err) {
          if (!mountedRef.current) return
          if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
            setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
          }
        } finally {
          submittingRef.current = false
          if (mountedRef.current) setSubmitting(false)
        }
        return
      }

      if (targetMode === 'lunar') {
        const l = values.lunar
        const parsedMonth = parseMonthKey(l.monthKey)
        if (!l.year || !parsedMonth || !l.day || l.hour === '' || l.minute === '') {
          setPendingSubmit(false)
          setError(STRINGS.paipanIncompleteInput)
          return
        }
        submittingRef.current = true
        setSubmitting(true)
        setPendingSubmit(false)
        try {
          const result = await api.paipanLunar({
            year: Number(l.year),
            month: parsedMonth.month,
            day: Number(l.day),
            is_leap_month: parsedMonth.isLeapMonth,
            hour: Number(l.hour),
            minute: Number(l.minute),
          })
          if (!mountedRef.current) return
          setChart(result)
          setSubmittedKey(snapshotKey)
        } catch (err) {
          if (!mountedRef.current) return
          if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
            setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
          }
        } finally {
          submittingRef.current = false
          if (mountedRef.current) setSubmitting(false)
        }
        return
      }

      const trimmed = {
        year: values.ganzhi.year.trim(),
        month: values.ganzhi.month.trim(),
        day: values.ganzhi.day.trim(),
        hour: values.ganzhi.hour.trim(),
        jieqi: values.ganzhi.jieqi.trim(),
      }
      if (!trimmed.year || !trimmed.month || !trimmed.day || !trimmed.hour || !trimmed.jieqi) {
        setPendingSubmit(false)
        setError(STRINGS.paipanIncompleteInput)
        return
      }
      submittingRef.current = true
      setSubmitting(true)
      setPendingSubmit(false)
      try {
        const result = await api.paipanGanzhi(trimmed)
        if (!mountedRef.current) return
        setChart(result)
        setSubmittedKey(snapshotKey)
      } catch (err) {
        if (!mountedRef.current) return
        if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
          setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
        }
      } finally {
        submittingRef.current = false
        if (mountedRef.current) setSubmitting(false)
      }
    },
    [api],
  )

  const cancelManualNow = useCallback(() => {
    if (manualNowTargetRef.current === null && !manualNowControllerRef.current) return
    manualNowSeqRef.current += 1
    manualNowControllerRef.current?.abort()
    manualNowControllerRef.current = null
    manualNowTargetRef.current = null
    setLoadingNow(false)
  }, [])

  const cancelPendingSubmit = useCallback(() => {
    if (!pendingSubmitRef.current) return
    pendingSubmitRef.current = null
    setPendingSubmit(false)
  }, [])

  // Any manual input edit or Clear takes precedence over in-flight initial or manual time fills.
  const markUserInteraction = useCallback(
    (targetMode: InputMode) => {
      initialNowTouchedModesRef.current.add(targetMode)
      if (manualNowTargetRef.current === targetMode) {
        cancelManualNow()
      }
      cancelPendingSubmit()
    },
    [cancelManualNow, cancelPendingSubmit],
  )

  const applyNowToMode = useCallback(
    async (targetMode: InputMode, silentErrors = false) => {
      initialNowTouchedModesRef.current.add(targetMode)
      manualNowControllerRef.current?.abort()
      const controller = new AbortController()
      manualNowControllerRef.current = controller
      manualNowTargetRef.current = targetMode
      const seq = ++manualNowSeqRef.current

      setLoadingNow(true)
      if (!silentErrors) {
        setError('')
        setLunarNotice('')
      }
      try {
        const now = await api.getNow(controller.signal)
        if (seq !== manualNowSeqRef.current || controller.signal.aborted || !mountedRef.current) return
        setGanzhiNowAvailable(Boolean(now.ganzhi))

        const nextSolar: SolarFormState = {
          year: String(now.solar.year),
          month: String(now.solar.month),
          day: String(now.solar.day),
          hour: String(now.solar.hour),
          minute: String(now.solar.minute),
        }
        const nextLunar: LunarFormState = {
          year: String(now.lunar.year),
          monthKey: monthKeyOf(now.lunar.month, now.lunar.is_leap_month),
          day: String(now.lunar.day),
          hour: String(now.lunar.hour),
          minute: String(now.lunar.minute),
        }
        const nextGanzhi: GanzhiFormState = now.ganzhi
          ? {
              year: now.ganzhi.year,
              month: now.ganzhi.month,
              day: now.ganzhi.day,
              hour: now.ganzhi.hour,
              jieqi: now.ganzhi.jieqi,
            }
          : EMPTY_GANZHI

        if (targetMode === 'solar') {
          setSolar(nextSolar)
          setError((prev) => (prev === STRINGS.paipanIncompleteInput ? '' : prev))
        } else if (targetMode === 'lunar') {
          const lunarSeq = ++lunarSeqRef.current
          setLoadingLunar(true)
          try {
            const yearData = await fetchLunarYear(now.lunar.year)
            if (
              seq !== manualNowSeqRef.current ||
              lunarSeq !== lunarSeqRef.current ||
              controller.signal.aborted ||
              !mountedRef.current
            ) {
              return
            }
            setLunarYearData(yearData)
            setLunar(nextLunar)
            setError((prev) => (prev === STRINGS.paipanIncompleteInput ? '' : prev))
          } finally {
            if (lunarSeq === lunarSeqRef.current && mountedRef.current) setLoadingLunar(false)
          }
        } else if (now.ganzhi) {
          setGanzhi(nextGanzhi)
          setError((prev) => (prev === STRINGS.paipanIncompleteInput ? '' : prev))
        }

        if (seq !== manualNowSeqRef.current || controller.signal.aborted || !mountedRef.current) return
        const queued = pendingSubmitRef.current
        if (queued && queued.source === 'manual' && queued.mode === targetMode) {
          pendingSubmitRef.current = null
          manualNowTargetRef.current = null
          manualNowControllerRef.current = null
          setLoadingNow(false)
          await executePaipan(targetMode, {
            solar: nextSolar,
            lunar: nextLunar,
            ganzhi: nextGanzhi,
          })
          return
        }
      } catch (err) {
        if (seq !== manualNowSeqRef.current || controller.signal.aborted || !mountedRef.current) return
        if (pendingSubmitRef.current?.source === 'manual') {
          pendingSubmitRef.current = null
          setPendingSubmit(false)
        }
        if (
          !silentErrors &&
          !(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))
        ) {
          setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
        }
      } finally {
        if (seq === manualNowSeqRef.current) {
          manualNowTargetRef.current = null
          manualNowControllerRef.current = null
          if (mountedRef.current) setLoadingNow(false)
        }
      }
    },
    [api, executePaipan, fetchLunarYear],
  )

  // Prefill current time from the backend on initial entry without overwriting user edits.
  useEffect(() => {
    const controller = new AbortController()
    initialNowPendingRef.current = true
    initialNowTouchedModesRef.current = new Set()

    api
      .getNow(controller.signal)
      .then((now) => {
        if (controller.signal.aborted || !mountedRef.current) return
        initialNowPendingRef.current = false
        setGanzhiNowAvailable(Boolean(now.ganzhi))

        const touched = initialNowTouchedModesRef.current
        const nextSolar: SolarFormState = {
          year: String(now.solar.year),
          month: String(now.solar.month),
          day: String(now.solar.day),
          hour: String(now.solar.hour),
          minute: String(now.solar.minute),
        }
        const nextLunar: LunarFormState = {
          year: String(now.lunar.year),
          monthKey: monthKeyOf(now.lunar.month, now.lunar.is_leap_month),
          day: String(now.lunar.day),
          hour: String(now.lunar.hour),
          minute: String(now.lunar.minute),
        }
        const nextGanzhi: GanzhiFormState = now.ganzhi
          ? {
              year: now.ganzhi.year,
              month: now.ganzhi.month,
              day: now.ganzhi.day,
              hour: now.ganzhi.hour,
              jieqi: now.ganzhi.jieqi,
            }
          : EMPTY_GANZHI

        if (!touched.has('solar')) setSolar(nextSolar)
        if (!touched.has('lunar')) setLunar(nextLunar)
        if (!touched.has('ganzhi') && now.ganzhi) setGanzhi(nextGanzhi)

        const activeMode = currentModeRef.current
        const filledActiveMode =
          !touched.has(activeMode) && (activeMode !== 'ganzhi' || Boolean(now.ganzhi))
        if (filledActiveMode) {
          setError((prev) => (prev === STRINGS.paipanIncompleteInput ? '' : prev))
        }

        const queued = pendingSubmitRef.current
        if (queued && queued.source === 'initial') {
          pendingSubmitRef.current = null
          if (!touched.has(queued.mode) && currentModeRef.current === queued.mode) {
            void executePaipan(queued.mode, {
              solar: nextSolar,
              lunar: nextLunar,
              ganzhi: nextGanzhi,
            })
          } else {
            setPendingSubmit(false)
          }
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || !mountedRef.current) return
        initialNowPendingRef.current = false
        if (pendingSubmitRef.current?.source === 'initial') {
          pendingSubmitRef.current = null
          setPendingSubmit(false)
          if (!(err instanceof ApiError && (err.code === 'bad_token' || err.code === 'sign_in_required'))) {
            setError(err instanceof Error ? err.message : STRINGS.genericNetworkError)
          }
        }
      })

    return () => {
      controller.abort()
      initialNowPendingRef.current = false
    }
  }, [api, executePaipan])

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
    markUserInteraction('solar')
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
    markUserInteraction('lunar')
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
    markUserInteraction('lunar')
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
    if (submittingRef.current || pendingSubmitRef.current) return

    // Queue submit once if an in-flight time fill for this mode has not finished yet.
    if (manualNowTargetRef.current === mode) {
      setError('')
      setLunarNotice('')
      pendingSubmitRef.current = { source: 'manual', mode }
      setPendingSubmit(true)
      return
    }
    if (initialNowPendingRef.current && !initialNowTouchedModesRef.current.has(mode)) {
      setError('')
      setLunarNotice('')
      pendingSubmitRef.current = { source: 'initial', mode }
      setPendingSubmit(true)
      return
    }

    if (mode === 'lunar' && loadingLunar) return
    await executePaipan(mode, { solar, lunar, ganzhi })
  }, [executePaipan, ganzhi, loadingLunar, lunar, mode, solar])

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void runPaipan()
  }

  const handleModeSwitch = (nextMode: InputMode) => {
    if (nextMode === mode) return
    cancelPendingSubmit()
    cancelManualNow()
    currentModeRef.current = nextMode
    setMode(nextMode)
    setError('')
  }

  const handleClear = () => {
    markUserInteraction(mode)
    setError('')
    setLunarNotice('')
    setChart(null)
    setSubmittedKey(null)
    if (mode === 'solar') {
      setSolar(EMPTY_SOLAR)
    } else if (mode === 'lunar') {
      lunarSeqRef.current += 1
      fetchingLunarYearRef.current = null
      setLoadingLunar(false)
      setLunar(EMPTY_LUNAR)
      setLunarYearData(null)
    } else {
      setGanzhi(EMPTY_GANZHI)
    }
  }

  const isCompact = useIsCompactPaipan()
  const isBusySubmitting = submitting || pendingSubmit
  const submitDisabled =
    isBusySubmitting || (mode === 'lunar' && loadingLunar && manualNowTargetRef.current !== 'lunar')
  const nowButtonDisabled =
    loadingNow || isBusySubmitting || (mode === 'ganzhi' && !ganzhiNowAvailable)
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
              onClick={() => handleModeSwitch('solar')}
            >
              {STRINGS.paipanModeSolar}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'lunar'}
              onClick={() => handleModeSwitch('lunar')}
            >
              {STRINGS.paipanModeLunar}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'ganzhi'}
              onClick={() => handleModeSwitch('ganzhi')}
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
                  markUserInteraction('solar')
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
                  markUserInteraction('solar')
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
                  markUserInteraction('solar')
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
                  markUserInteraction('lunar')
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
                  markUserInteraction('lunar')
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
                  markUserInteraction('lunar')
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
                  markUserInteraction('ganzhi')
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
                  markUserInteraction('ganzhi')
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
                  markUserInteraction('ganzhi')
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
                  markUserInteraction('ganzhi')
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
                  markUserInteraction('ganzhi')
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
              disabled={submitDisabled}
            >
              {isBusySubmitting ? STRINGS.paipanBtnSubmitting : STRINGS.paipanBtnSubmit}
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
              disabled={submitDisabled}
            >
              {isBusySubmitting ? STRINGS.paipanBtnSubmitting : STRINGS.paipanBtnSubmit}
            </button>
          </div>
        )}
      </form>

      <PaipanBoard
        chart={chart}
        stale={isStale}
        submitting={isBusySubmitting}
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
