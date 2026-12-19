export const MIN_YEAR = 1900
export const MAX_YEAR = 2100

export const YEAR_OPTIONS: number[] = Array.from(
  { length: MAX_YEAR - MIN_YEAR + 1 },
  (_, index) => MIN_YEAR + index,
)

export const SOLAR_MONTH_OPTIONS: number[] = Array.from({ length: 12 }, (_, index) => index + 1)

export const HOUR_OPTIONS: number[] = Array.from({ length: 24 }, (_, index) => index)

export const MINUTE_OPTIONS: number[] = Array.from({ length: 60 }, (_, index) => index)

export const LUNAR_DAY_NAMES = [
  '初一',
  '初二',
  '初三',
  '初四',
  '初五',
  '初六',
  '初七',
  '初八',
  '初九',
  '初十',
  '十一',
  '十二',
  '十三',
  '十四',
  '十五',
  '十六',
  '十七',
  '十八',
  '十九',
  '二十',
  '廿一',
  '廿二',
  '廿三',
  '廿四',
  '廿五',
  '廿六',
  '廿七',
  '廿八',
  '廿九',
  '三十',
] as const

const STEMS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'] as const
const BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'] as const

export const SIXTY_JIAZI: string[] = Array.from(
  { length: 60 },
  (_, index) => `${STEMS[index % 10]}${BRANCHES[index % 12]}`,
)

export const SOLAR_TERMS = [
  '小寒',
  '大寒',
  '立春',
  '雨水',
  '惊蛰',
  '春分',
  '清明',
  '谷雨',
  '立夏',
  '小满',
  '芒种',
  '夏至',
  '小暑',
  '大暑',
  '立秋',
  '处暑',
  '白露',
  '秋分',
  '寒露',
  '霜降',
  '立冬',
  '小雪',
  '大雪',
  '冬至',
] as const

/* Fixed south-up Luo Shu display order: 巽四 离九 坤二 / 震三 中五 兑七 / 艮八 坎一 乾六. */
export const PALACE_GRID_ORDER = [4, 9, 2, 3, 5, 7, 8, 1, 6] as const

export const PALACE_NAMES_BY_NUMBER: Record<number, string> = {
  1: '坎一',
  2: '坤二',
  3: '震三',
  4: '巽四',
  5: '中五',
  6: '乾六',
  7: '兑七',
  8: '艮八',
  9: '离九',
}

export function daysInSolarMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return 31
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/* Display-only mapping from 24-hour clock to traditional twelve shichen (23 and 0 are 子时). */
export function hourToShichen(hour: number | string): string | null {
  let num: number
  if (typeof hour === 'string') {
    const trimmed = hour.trim()
    if (!/^\d+$/.test(trimmed)) return null
    num = Number(trimmed)
  } else {
    num = hour
  }
  if (!Number.isInteger(num) || num < 0 || num > 23) return null
  return `${BRANCHES[Math.floor(((num + 1) % 24) / 2)]}时`
}
