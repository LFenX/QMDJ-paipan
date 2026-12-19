import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { CalendarNowResponse, LunarMonthOption, LunarYearResponse } from '../src/api/types.ts'

interface RawLunarYear {
  new_year: string
  leap: number
  months: number[]
}

interface RawCalendarData {
  solar_term_names: string[]
  solar_terms: Record<string, string[]>
  lunar: Record<string, RawLunarYear>
}

const FIRST_YEAR = 1900
const LAST_YEAR = 2100
const MS_PER_DAY = 86_400_000
const LAST_SOLAR_UTC = Date.UTC(2100, 11, 31)
const MONTH_NAMES = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'] as const

let cachedData: RawCalendarData | null = null

function loadCalendarData(): RawCalendarData {
  if (cachedData) return cachedData
  const filePath = resolve(import.meta.dirname, '../../../data/calendar_1900_2100.json')
  cachedData = JSON.parse(readFileSync(filePath, 'utf-8')) as RawCalendarData
  return cachedData
}

function parseUtcDate(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export class CalendarMockError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export function getLunarYear(year: number): LunarYearResponse {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new CalendarMockError('out_of_range', `农历年份应在 ${FIRST_YEAR} 到 ${LAST_YEAR} 之间`)
  }
  const data = loadCalendarData()
  const entry = data.lunar[String(year)]
  if (!entry) {
    throw new CalendarMockError('out_of_range', `农历年份应在 ${FIRST_YEAR} 到 ${LAST_YEAR} 之间`)
  }

  const newYearUtc = parseUtcDate(entry.new_year)
  let offsetDays = 0
  const months: LunarMonthOption[] = []

  for (let i = 0; i < entry.months.length; i++) {
    const rawDays = entry.months[i]
    const isLeap = entry.leap !== 0 && i === entry.leap
    const monthNum = entry.leap !== 0 && i >= entry.leap ? i : i + 1
    const startUtc = newYearUtc + offsetDays * MS_PER_DAY
    offsetDays += rawDays

    if (startUtc > LAST_SOLAR_UTC) break
    const remainingSupported = Math.floor((LAST_SOLAR_UTC - startUtc) / MS_PER_DAY) + 1
    const days = Math.min(rawDays, remainingSupported)
    const baseName = `${MONTH_NAMES[monthNum - 1]}月`

    months.push({
      month: monthNum,
      is_leap_month: isLeap,
      name: isLeap ? `闰${baseName}` : baseName,
      days,
    })
  }

  return {
    year,
    leap_month: entry.leap,
    months,
  }
}

export function getCalendarNow(now: Date = new Date()): CalendarNowResponse {
  const data = loadCalendarData()
  const solar = {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour: now.getHours(),
    minute: now.getMinutes(),
  }

  const targetUtc = Date.UTC(solar.year, solar.month - 1, solar.day)
  let lunarYear = solar.year
  const currentEntry = data.lunar[String(lunarYear)]
  if (!currentEntry) {
    throw new CalendarMockError('out_of_range', '当前日期超出 1900-2100 历表支持范围')
  }
  if (targetUtc < parseUtcDate(currentEntry.new_year)) {
    lunarYear -= 1
  }
  const entry = data.lunar[String(lunarYear)]
  if (!entry) {
    throw new CalendarMockError('out_of_range', '当前日期超出 1900-2100 历表支持范围')
  }

  let left = Math.floor((targetUtc - parseUtcDate(entry.new_year)) / MS_PER_DAY)
  for (let i = 0; i < entry.months.length; i++) {
    const days = entry.months[i]
    if (left < days) {
      const isLeap = entry.leap !== 0 && i === entry.leap
      const month = entry.leap !== 0 && i >= entry.leap ? i : i + 1
      return {
        solar,
        lunar: {
          year: lunarYear,
          month,
          day: left + 1,
          is_leap_month: isLeap,
          hour: solar.hour,
          minute: solar.minute,
        },
      }
    }
    left -= days
  }

  throw new CalendarMockError('out_of_range', '农历月表与春节日期不符')
}
