import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { getLunarYear } from '../../dev/calendar'
import { ApiClient } from '../api/client'
import type { PaipanChart } from '../api/types'
import { hourToShichen } from '../paipan/constants'
import { STRINGS } from '../strings'
import { PaipanPage } from './PaipanPage'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

const SAMPLE_CHART: PaipanChart = {
  board_key: '阴遁5局-丙申',
  header: '癸卯年(属兔,平年) 壬戌月 丙寅日 丙申时 霜降 阴遁 上元日',
  pillars: { year: '癸卯', month: '壬戌', day: '丙寅', hour: '丙申' },
  jieqi: '霜降',
  dun: '阴遁',
  yuan: '上元',
  ju: { number: 5, palace: '中五' },
  xunshou: '甲午辛',
  zhifu: { star: '天芮', palace: '兑七' },
  zhishi: { door: '死', palace: '离九' },
  solar: { year: 2023, month: 11, day: 4, hour: 15, minute: 30 },
  lunar: {
    year: 2023,
    month: 9,
    day: 21,
    is_leap_month: false,
    text: '二〇二三年九月廿一',
    zodiac: '兔',
  },
  palaces: [
    { number: 1, palace: '坎一', row: 2, col: 1, god: '九地', door: '生', is_zhishi: false, star: '天禽', earth: ['甲辰壬'], heaven: ['乙'] },
    { number: 2, palace: '坤二', row: 0, col: 2, god: '太阴', door: '景', is_zhishi: false, star: '天心', earth: ['甲午辛', '甲子戊'], heaven: ['丙'] },
    { number: 3, palace: '震三', row: 1, col: 0, god: '白虎', door: '伤', is_zhishi: false, star: '天柱', earth: ['甲申庚'], heaven: ['丁'] },
    { number: 4, palace: '巽四', row: 0, col: 0, god: '六合', door: '杜', is_zhishi: false, star: '天任', earth: ['甲戌己'], heaven: ['甲寅癸'] },
    { number: 5, palace: '中五', row: 1, col: 1, god: '', door: '', is_zhishi: false, star: '天英', earth: ['甲子戊'], heaven: [] },
    { number: 6, palace: '乾六', row: 2, col: 2, god: '玄武', door: '休', is_zhishi: false, star: '天蓬', earth: ['乙'], heaven: ['甲午辛', '甲子戊'] },
    { number: 7, palace: '兑七', row: 1, col: 2, god: '值符', door: '惊', is_zhishi: false, star: '天芮', earth: ['丙'], heaven: ['甲辰壬'] },
    { number: 8, palace: '艮八', row: 2, col: 0, god: '九天', door: '开', is_zhishi: false, star: '天冲', earth: ['丁'], heaven: ['甲申庚'] },
    { number: 9, palace: '离九', row: 0, col: 1, god: '螣蛇', door: '死', is_zhishi: true, star: '天辅', earth: ['甲寅癸'], heaven: ['甲戌己'] },
  ],
}

const EXPECTED_EMPTY_PALACE_TEXT = [
  '巽四',
  '离九',
  '坤二',
  '震三',
  '寄二中宫',
  '兑七',
  '艮八',
  '坎一',
  '乾六',
]

describe('PaipanPage interactions', () => {
  it('renders an empty nine-palace board with only palace names before paipan, uses zero native selects, and displays Chinese Ju name after paipan', async () => {
    const user = userEvent.setup()
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2023, month: 11, day: 4, hour: 15, minute: 30 },
          lunar: { year: 2023, month: 9, day: 21, is_leap_month: false, hour: 15, minute: 30 },
          ganzhi: { year: '癸卯', month: '壬戌', day: '丙寅', hour: '丙申', jieqi: '霜降' },
        })
      }
      if (url.startsWith('/api/calendar/lunar-year?year=')) {
        const year = Number(new URL(url, 'http://127.0.0.1').searchParams.get('year'))
        return jsonResponse(getLunarYear(year))
      }
      if (url === '/api/paipan/solar') {
        return jsonResponse(SAMPLE_CHART)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    const { container } = render(<PaipanPage api={api} />)

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2023')
    })

    // Zero native <select> elements in all three input modes
    expect(container.querySelectorAll('select')).toHaveLength(0)
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeLunar }))
    expect(container.querySelectorAll('select')).toHaveLength(0)
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeGanzhi }))
    expect(container.querySelectorAll('select')).toHaveLength(0)
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeSolar }))

    // Empty board shows only 9 palace labels (with 寄二 + 中宫 in center) and nothing else
    const emptyCells = Array.from(container.querySelectorAll<HTMLElement>('.qm-palace'))
    expect(emptyCells).toHaveLength(9)
    expect(emptyCells.map((el) => el.textContent?.trim())).toEqual(EXPECTED_EMPTY_PALACE_TEXT)
    expect(container.querySelectorAll('[data-field="god"], [data-field="star"], [data-field="door"], [data-field="heaven"], [data-field="earth"], .qm-stem-plus')).toHaveLength(0)
    expect(screen.getByText(STRINGS.paipanEmptyPrompt)).toBeInTheDocument()
    expect(container.querySelector('.qm-pillar.is-now')).toBeNull()

    // Legend is visible even before paipan
    const legend = screen.getByLabelText(STRINGS.paipanLegendAria)
    expect(legend).toHaveTextContent('八神九星天盘地盘八门')

    // Run paipan and verify Chinese Ju name, tooltips, bottom echo, and absence of raw header/board_key
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    await waitFor(() => {
      expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    })
    expect(screen.queryByText('阴遁5局-丙申')).not.toBeInTheDocument()
    expect(screen.queryByText(SAMPLE_CHART.header)).not.toBeInTheDocument()
    expect(container.querySelector('.qm-pillar.is-now')).toHaveTextContent('时柱丙申')
    expect(screen.getByText('2023年11月4日 15时30分')).toBeInTheDocument()
    expect(screen.getByText('二〇二三年九月廿一')).toBeInTheDocument()
    expect(screen.getByText('属兔，平年')).toBeInTheDocument()

    // Verify descriptive tooltips on board items
    const duiCell = container.querySelector<HTMLElement>('.qm-palace[data-palace="兑七"]')!
    expect(duiCell.querySelector('[data-field="star"]')).toHaveAttribute('title', '九星：天芮（值符星）')
    const liCell = container.querySelector<HTMLElement>('.qm-palace[data-palace="离九"]')!
    expect(liCell.querySelector('[data-field="door"]')).toHaveAttribute('title', '八门：死门（值使门）')
  })

  it('supports ‹ › stepping with edge disabling, direct typing, day clamping, exact minutes, stale overlay, and clear', async () => {
    const user = userEvent.setup()
    let submittedPayload: unknown = null

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2024, month: 2, day: 29, hour: 0, minute: 47 },
          lunar: { year: 2024, month: 1, day: 20, is_leap_month: false, hour: 0, minute: 47 },
        })
      }
      if (url === '/api/paipan/solar') {
        submittedPayload = JSON.parse(String(init?.body))
        return jsonResponse(SAMPLE_CHART)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    const { container } = render(<PaipanPage api={api} />)

    const yearCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
    const dayCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldDay })
    const hourCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldHour })
    const minuteCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldMinute })

    await waitFor(() => {
      expect(yearCombo).toHaveValue('2024')
    })

    // Hour is at 0 -> prev button is disabled; next button steps to 1
    const hourPrev = screen.getByRole('button', { name: STRINGS.paipanStepPrev(STRINGS.paipanFieldHour) })
    const hourNext = screen.getByRole('button', { name: STRINGS.paipanStepNext(STRINGS.paipanFieldHour) })
    expect(hourPrev).toBeDisabled()
    await user.click(hourNext)
    expect(hourCombo).toHaveValue('1')
    expect(hourPrev).toBeEnabled()

    // Feb 2024 is a leap year -> 29 day options
    await user.click(dayCombo)
    expect(within(screen.getByRole('listbox', { name: STRINGS.paipanFieldDay })).getAllByRole('option')).toHaveLength(29)
    expect(dayCombo).toHaveValue('29')

    // Stepping year with › from 2024 -> 2025 clamps Feb 29 -> 28 and updates options to 28
    await user.click(screen.getByRole('button', { name: STRINGS.paipanStepNext(STRINGS.paipanFieldYear) }))
    expect(yearCombo).toHaveValue('2025')
    expect(dayCombo).toHaveValue('28')
    await user.click(dayCombo)
    expect(within(screen.getByRole('listbox', { name: STRINGS.paipanFieldDay })).getAllByRole('option')).toHaveLength(28)
    await user.keyboard('{Escape}')

    // Typing year directly ("2026" + Enter) works and updates value
    await user.click(yearCombo)
    await user.clear(yearCombo)
    await user.type(yearCombo, '2026')
    await user.keyboard('{Enter}')
    expect(yearCombo).toHaveValue('2026')

    // Boundary check: typing 1900 disables ‹, typing 2100 disables ›
    await user.click(yearCombo)
    await user.clear(yearCombo)
    await user.type(yearCombo, '1900')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: STRINGS.paipanStepPrev(STRINGS.paipanFieldYear) })).toBeDisabled()

    await user.click(yearCombo)
    await user.clear(yearCombo)
    await user.type(yearCombo, '2100')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: STRINGS.paipanStepNext(STRINGS.paipanFieldYear) })).toBeDisabled()

    // Set back to 2025 via typing + blur (without Enter) and submit exact minute (47)
    await user.click(yearCombo)
    await user.clear(yearCombo)
    await user.type(yearCombo, '2025')
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))

    await waitFor(() => {
      expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    })
    expect(submittedPayload).toEqual({
      year: 2025,
      month: 2,
      day: 28,
      hour: 1,
      minute: 47,
    })

    // Stepping minute marks the displayed chart stale with non-shifting overlay notice
    await user.click(screen.getByRole('button', { name: STRINGS.paipanStepNext(STRINGS.paipanFieldMinute) }))
    expect(minuteCombo).toHaveValue('48')
    expect(screen.getByText(STRINGS.paipanStaleNotice)).toBeInTheDocument()

    // Clicking clear empties inputs and returns to the empty nine-palace board
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnClear }))
    expect(screen.getByText(STRINGS.paipanEmptyPrompt)).toBeInTheDocument()
    expect(yearCombo).toHaveValue('')
    const clearedCells = Array.from(container.querySelectorAll<HTMLElement>('.qm-palace'))
    expect(clearedCells.map((el) => el.textContent?.trim())).toEqual(EXPECTED_EMPTY_PALACE_TEXT)
  })

  it('lists lunar leap months from lunar-year API, falls back with notice when switching years, and caps 2100-12 to 1 day', async () => {
    const user = userEvent.setup()
    let submittedLunar: unknown = null

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2025, month: 8, day: 1, hour: 10, minute: 35 },
          lunar: { year: 2025, month: 6, day: 8, is_leap_month: true, hour: 10, minute: 35 },
        })
      }
      if (url.startsWith('/api/calendar/lunar-year?year=')) {
        const year = Number(new URL(url, 'http://127.0.0.1').searchParams.get('year'))
        return jsonResponse(getLunarYear(year))
      }
      if (url === '/api/paipan/lunar') {
        submittedLunar = JSON.parse(String(init?.body))
        return jsonResponse(SAMPLE_CHART)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(<PaipanPage api={api} />)

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2025')
    })

    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeLunar }))
    const lunarMonthCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldMonth })
    const lunarDayCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldDay })

    await waitFor(() => {
      expect(lunarMonthCombo).toHaveValue('闰六')
    })
    expect(lunarDayCombo).toHaveValue('初八')

    // Open lunar month listbox and confirm option omits repeated "月" unit
    await user.click(lunarMonthCombo)
    expect(screen.getByRole('option', { name: '闰六' })).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Typing full name "闰六月" still matches and selects "闰六"
    await user.click(lunarMonthCombo)
    await user.clear(lunarMonthCombo)
    await user.type(lunarMonthCombo, '闰六月')
    await user.keyboard('{Enter}')
    expect(lunarMonthCombo).toHaveValue('闰六')

    // Submit lunar leap month with exact minute
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    await waitFor(() => {
      expect(submittedLunar).toEqual({
        year: 2025,
        month: 6,
        day: 8,
        is_leap_month: true,
        hour: 10,
        minute: 35,
      })
    })

    // Stepping year from 2025 (leap 6) to 2024 (no leap month) falls back to normal 六 with notice
    await user.click(screen.getByRole('button', { name: STRINGS.paipanStepPrev(STRINGS.paipanFieldYear) }))
    await waitFor(() => {
      expect(lunarMonthCombo).toHaveValue('六')
    })
    expect(screen.getByText('2024年没有闰六月，已改选六月')).toBeInTheDocument()

    // Switching to 2100 十二 restricts days strictly to 初一 (1 option)
    const lunarYearCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
    await user.click(lunarYearCombo)
    await user.clear(lunarYearCombo)
    await user.type(lunarYearCombo, '2100')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(lunarMonthCombo).toBeEnabled()
    })
    await user.click(lunarMonthCombo)
    await user.click(screen.getByRole('option', { name: '十二' }))
    expect(lunarDayCombo).toHaveValue('初一')
    await user.click(lunarDayCombo)
    expect(within(screen.getByRole('listbox', { name: STRINGS.paipanFieldDay })).getAllByRole('option')).toHaveLength(1)
  })

  it('filters 60 Jiazi & 24 solar terms in ganzhi mode, disables now button when ganzhi is absent, and displays server errors', async () => {
    const user = userEvent.setup()
    let includeGanzhi = false
    let submittedGanzhi: unknown = null

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2025, month: 8, day: 1, hour: 10, minute: 0 },
          lunar: { year: 2025, month: 6, day: 8, is_leap_month: true, hour: 10, minute: 0 },
          ...(includeGanzhi
            ? { ganzhi: { year: '乙巳', month: '癸未', day: '壬寅', hour: '乙巳', jieqi: '大暑' } }
            : {}),
        })
      }
      if (url === '/api/paipan/ganzhi') {
        submittedGanzhi = JSON.parse(String(init?.body))
        if ((submittedGanzhi as { jieqi: string }).jieqi === '不存在') {
          return jsonResponse({ error: { code: 'invalid_jieqi', message: '节气名称无效' } }, 400)
        }
        return jsonResponse({
          ...SAMPLE_CHART,
          header: '癸卯年 壬戌月 丙寅日 丙申时 霜降 阴遁 上元日',
          solar: null,
          lunar: null,
        })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    const { container } = render(<PaipanPage api={api} />)

    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeGanzhi }))

    // Verify units on right are 年 月 日 时 节
    const units = Array.from(container.querySelectorAll('.qm-field-unit')).map((el) => el.textContent)
    expect(units).toEqual(['年', '月', '日', '时', '节'])

    // Without ganzhi key in /api/calendar/now, the current-time button is disabled
    await waitFor(() => {
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnNow })).toBeDisabled()
    })

    // Type to filter 60 Jiazi & select via keyboard
    const yearCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYearPillar })
    await user.type(yearCombo, '癸卯')
    await user.keyboard('{Enter}')
    expect(yearCombo).toHaveValue('癸卯')

    await user.type(screen.getByRole('combobox', { name: STRINGS.paipanFieldMonthPillar }), '壬戌')
    await user.keyboard('{Enter}')
    await user.type(screen.getByRole('combobox', { name: STRINGS.paipanFieldDayPillar }), '丙寅')
    await user.keyboard('{Enter}')
    await user.type(screen.getByRole('combobox', { name: STRINGS.paipanFieldHourPillar }), '丙申')
    await user.keyboard('{Enter}')

    // Filter solar term by typing partial text "霜"
    const jieqiCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldJieqi })
    await user.type(jieqiCombo, '霜')
    expect(screen.getByRole('option', { name: '霜降' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '冬至' })).not.toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(jieqiCombo).toHaveValue('霜降')

    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    await waitFor(() => {
      expect(submittedGanzhi).toEqual({
        year: '癸卯',
        month: '壬戌',
        day: '丙寅',
        hour: '丙申',
        jieqi: '霜降',
      })
    })
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    // Ganzhi mode omits solar/lunar/zodiac echo while keeping legend visible
    expect(container.querySelector('.qm-echo')?.textContent).toBe('')
    expect(screen.getByLabelText(STRINGS.paipanLegendAria)).toBeInTheDocument()

    // Server 400 error displays verbatim inside overlay alert
    await user.clear(jieqiCombo)
    await user.type(jieqiCombo, '不存在')
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('节气名称无效')
    })

    // Verify enabling ganzhi on /api/calendar/now fills all 5 fields
    includeGanzhi = true
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeSolar }))
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnNow }))
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeGanzhi }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnNow })).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnNow }))
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldJieqi })).toHaveValue('大暑')
    })
  })

  it('closes previous FilterSelect dropdown on Tab/Shift+Tab and flips upward when space below is insufficient', async () => {
    const user = userEvent.setup()
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2025, month: 8, day: 1, hour: 10, minute: 0 },
          lunar: { year: 2025, month: 6, day: 8, is_leap_month: true, hour: 10, minute: 0 },
          ganzhi: { year: '乙巳', month: '癸未', day: '壬寅', hour: '乙巳', jieqi: '大暑' },
        })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(<PaipanPage api={api} />)

    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeGanzhi }))

    const yearCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYearPillar })
    const monthCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldMonthPillar })

    await user.click(yearCombo)
    expect(screen.getAllByRole('listbox')).toHaveLength(1)
    expect(yearCombo).toHaveAttribute('aria-expanded', 'true')

    // Tab to second combobox -> first closes, only second listbox is open
    await user.tab()
    expect(monthCombo).toHaveFocus()
    expect(screen.getAllByRole('listbox')).toHaveLength(1)
    expect(yearCombo).toHaveAttribute('aria-expanded', 'false')
    expect(monthCombo).toHaveAttribute('aria-expanded', 'true')

    // Shift+Tab back to first combobox -> second closes, only first listbox is open
    await user.tab({ shift: true })
    expect(yearCombo).toHaveFocus()
    expect(screen.getAllByRole('listbox')).toHaveLength(1)
    expect(monthCombo).toHaveAttribute('aria-expanded', 'false')
    expect(yearCombo).toHaveAttribute('aria-expanded', 'true')

    // Clicking outside closes the dropdown
    fireEvent.mouseDown(document.body)
    expect(screen.queryAllByRole('listbox')).toHaveLength(0)

    // Mock anchor near bottom of viewport -> popup flips upward
    const anchor = yearCombo.parentElement!
    const spy = vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 650,
      top: 650,
      bottom: 686,
      left: 100,
      right: 220,
      width: 120,
      height: 36,
      toJSON: () => ({}),
    })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 })
    await user.click(yearCombo)
    expect(screen.getByRole('listbox')).toHaveAttribute('data-placement', 'top')
    spy.mockRestore()
  })

  it('opens FilterSelect as a bottom sheet dialog on phone widths with search filtering and zero native selects', async () => {
    const user = userEvent.setup()
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('559px'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    try {
      const fetcher = vi.fn<typeof fetch>(async (input) => {
        if (String(input) === '/api/calendar/now') {
          return jsonResponse({
            solar: { year: 2025, month: 8, day: 1, hour: 10, minute: 0 },
            lunar: { year: 2025, month: 6, day: 8, is_leap_month: true, hour: 10, minute: 0 },
            ganzhi: { year: '乙巳', month: '癸未', day: '壬寅', hour: '乙巳', jieqi: '大暑' },
          })
        }
        return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
      })

      const api = new ApiClient({ token: 'tok', fetcher })
      const { container } = render(<PaipanPage api={api} />)

      const yearCombo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
      await waitFor(() => {
        expect(yearCombo).toHaveValue('2025')
      })
      expect(yearCombo).toHaveAttribute('readonly')
      expect(container.querySelectorAll('select')).toHaveLength(0)

      await user.click(yearCombo)
      const dialog = screen.getByRole('dialog', { name: STRINGS.paipanSheetTitle(STRINGS.paipanFieldYear) })
      expect(within(dialog).getByRole('listbox')).toHaveAttribute('data-presentation', 'sheet')

      const searchInput = within(dialog).getByRole('searchbox')
      await user.type(searchInput, '2024')
      await user.click(within(dialog).getByRole('option', { name: '2024' }))
      expect(yearCombo).toHaveValue('2024')
      expect(screen.queryByRole('dialog')).toBeNull()

      // Short list (month, 12 items) opens without forcing a search box and closes on Escape
      await user.click(screen.getByRole('combobox', { name: STRINGS.paipanFieldMonth }))
      const monthDialog = screen.getByRole('dialog', {
        name: STRINGS.paipanSheetTitle(STRINGS.paipanFieldMonth),
      })
      expect(within(monthDialog).queryByRole('searchbox')).toBeNull()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it('maps all 24 hours to the twelve shichen and handles empty/out-of-range values', () => {
    const expected: Record<number, string> = {
      0: '子时',
      1: '丑时',
      2: '丑时',
      3: '寅时',
      4: '寅时',
      5: '卯时',
      6: '卯时',
      7: '辰时',
      8: '辰时',
      9: '巳时',
      10: '巳时',
      11: '午时',
      12: '午时',
      13: '未时',
      14: '未时',
      15: '申时',
      16: '申时',
      17: '酉时',
      18: '酉时',
      19: '戌时',
      20: '戌时',
      21: '亥时',
      22: '亥时',
      23: '子时',
    }
    for (let h = 0; h < 24; h++) {
      expect(hourToShichen(h)).toBe(expected[h])
      expect(hourToShichen(String(h))).toBe(expected[h])
    }
    expect(hourToShichen('')).toBeNull()
    expect(hourToShichen('   ')).toBeNull()
    expect(hourToShichen(-1)).toBeNull()
    expect(hourToShichen(24)).toBeNull()
    expect(hourToShichen('abc')).toBeNull()
  })

  it('renders unified input bar with up=next / down=prev arrows, live sizer, shichen badge, and empty info bar state (ui-016)', async () => {
    const user = userEvent.setup()
    let submittedSolar: Record<string, unknown> | null = null

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2026, month: 12, day: 20, hour: 5, minute: 58 },
          lunar: { year: 2026, month: 11, day: 12, is_leap_month: false, hour: 23, minute: 59 },
          ganzhi: { year: '丙午', month: '庚子', day: '戊辰', hour: '乙卯', jieqi: '大雪' },
        })
      }
      if (url.startsWith('/api/calendar/lunar-year?year=')) {
        const year = Number(new URL(url, 'http://127.0.0.1').searchParams.get('year'))
        return jsonResponse(getLunarYear(year))
      }
      if (url === '/api/paipan/solar') {
        submittedSolar = JSON.parse(String(init?.body)) as Record<string, unknown>
        return jsonResponse(SAMPLE_CHART)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    const { container } = render(<PaipanPage api={api} />)

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldHour })).toHaveValue('5')
    })

    // Empty state before paipan: 待排盘 + prompt + 7 muted dashes + no .is-now highlight
    expect(screen.getByText(STRINGS.paipanEmptyTitle)).toBeInTheDocument()
    expect(screen.getByText(STRINGS.paipanEmptyPrompt)).toBeInTheDocument()
    expect(container.querySelectorAll('.qm-info dd.qm-nil')).toHaveLength(7)
    expect(container.querySelector('.qm-pillar.is-now')).toBeNull()

    // Shichen badge shows 卯时 for hour 5, updates to 丑时/子时, and is never sent to backend
    expect(container.querySelector('.qm-shichen')).toHaveTextContent('卯时')
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    await waitFor(() => {
      expect(submittedSolar).toEqual({ year: 2026, month: 12, day: 20, hour: 5, minute: 58 })
    })
    expect(submittedSolar).not.toHaveProperty('shichen')

    // Desktop up arrow (.is-up) increments (+1) and down arrow (.is-down) decrements (-1), disabling at bounds
    const minUp = container.querySelector<HTMLButtonElement>('.qm-seg.is-n .qm-seg-step.is-up')!
    const minDown = container.querySelector<HTMLButtonElement>('.qm-seg.is-n .qm-seg-step.is-down')!
    expect(minUp).toHaveAttribute('aria-label', STRINGS.paipanStepNext(STRINGS.paipanFieldMinute))
    expect(minDown).toHaveAttribute('aria-label', STRINGS.paipanStepPrev(STRINGS.paipanFieldMinute))
    expect(minUp).toBeEnabled()
    await user.click(minUp)
    expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldMinute })).toHaveValue('59')
    expect(minUp).toBeDisabled()
    await user.click(minDown)
    expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldMinute })).toHaveValue('58')
    expect(minUp).toBeEnabled()

    // Sizer mirrors live typed value so input width expands without field-sizing
    const yearInput = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
    const yearSizer = container.querySelector('.qm-seg.is-y .qm-seg-sizer')!
    expect(yearSizer).toHaveTextContent('2026')
    await user.click(yearInput)
    await user.clear(yearInput)
    await user.type(yearInput, '2033')
    expect(yearSizer).toHaveTextContent('2033')
    await user.keyboard('{Enter}')

    // Clicking unit label inside segment opens dropdown
    fireEvent.mouseDown(container.querySelector('.qm-seg.is-m .qm-field-unit')!)
    expect(screen.getByRole('listbox', { name: STRINGS.paipanFieldMonth })).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Lunar shows 子时 for 23时, Ganzhi hides shichen badge
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeLunar }))
    await waitFor(() => {
      expect(container.querySelector('.qm-shichen')).toHaveTextContent('子时')
    })
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeGanzhi }))
    expect(container.querySelector('.qm-shichen')).toBeNull()

    // Clear resets back to solar/empty: hides shichen badge, restores 待排盘 + 7 dashes
    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeSolar }))
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnClear }))
    expect(container.querySelector('.qm-shichen')).toBeNull()
    expect(screen.getByText(STRINGS.paipanEmptyTitle)).toBeInTheDocument()
    expect(container.querySelectorAll('.qm-info dd.qm-nil')).toHaveLength(7)

    // Incomplete submit still displays error alert cleanly without being covered by 待排盘
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    expect(screen.getByRole('alert')).toHaveTextContent(STRINGS.paipanIncompleteInput)
    expect(screen.getByText(STRINGS.paipanEmptyTitle)).toBeInTheDocument()
  })
})

type TestMode = 'solar' | 'lunar' | 'ganzhi'
type TestTrigger = 'initial' | 'manual'

const DELAYED_NOW_PAYLOAD = {
  solar: { year: 2025, month: 8, day: 1, hour: 10, minute: 35 },
  lunar: { year: 2025, month: 6, day: 8, is_leap_month: true, hour: 10, minute: 35 },
  ganzhi: { year: '乙巳', month: '癸未', day: '壬寅', hour: '乙巳', jieqi: '大暑' },
}

const MODE_TAB_LABEL: Record<TestMode, string> = {
  solar: STRINGS.paipanModeSolar,
  lunar: STRINGS.paipanModeLunar,
  ganzhi: STRINGS.paipanModeGanzhi,
}

const OTHER_MODE: Record<TestMode, TestMode> = {
  solar: 'lunar',
  lunar: 'ganzhi',
  ganzhi: 'solar',
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createControlledPaipanHarness() {
  const nowQueue: Array<ReturnType<typeof createDeferred<Response>>> = []
  let autoResolveNow = false
  const paipanCalls: Array<{ url: string; body: Record<string, unknown> }> = []

  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url === '/api/calendar/now') {
      if (autoResolveNow) {
        return jsonResponse(DELAYED_NOW_PAYLOAD)
      }
      const d = createDeferred<Response>()
      nowQueue.push(d)
      return d.promise
    }
    if (url.startsWith('/api/calendar/lunar-year?year=')) {
      const year = Number(new URL(url, 'http://127.0.0.1').searchParams.get('year'))
      return jsonResponse(getLunarYear(year))
    }
    if (url.startsWith('/api/paipan/')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      paipanCalls.push({ url, body })
      return jsonResponse(SAMPLE_CHART)
    }
    return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
  })

  return {
    api: new ApiClient({ token: 'tok', fetcher }),
    nowQueue,
    paipanCalls,
    setAutoResolveNow: (v: boolean) => {
      autoResolveNow = v
    },
  }
}

async function prepareTrigger(
  user: ReturnType<typeof userEvent.setup>,
  harness: ReturnType<typeof createControlledPaipanHarness>,
  mode: TestMode,
  trigger: TestTrigger,
) {
  if (trigger === 'initial') {
    const view = render(<PaipanPage api={harness.api} />)
    if (mode !== 'solar') {
      await user.click(screen.getByRole('tab', { name: MODE_TAB_LABEL[mode] }))
    }
    await waitFor(() => {
      expect(harness.nowQueue.length).toBeGreaterThanOrEqual(1)
    })
    return { view, pendingNow: harness.nowQueue[harness.nowQueue.length - 1] }
  }

  // For manual "当前时间" click: let initial fill finish, switch mode, clear inputs, then click "当前时间"
  harness.setAutoResolveNow(true)
  const view = render(<PaipanPage api={harness.api} />)
  await waitFor(() => {
    expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2025')
  })
  if (mode !== 'solar') {
    await user.click(screen.getByRole('tab', { name: MODE_TAB_LABEL[mode] }))
    if (mode === 'lunar') {
      await waitFor(() => {
        expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldMonth })).toHaveValue('闰六')
      })
    }
  }
  await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnClear }))
  harness.setAutoResolveNow(false)
  await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnNow }))
  await waitFor(() => {
    expect(harness.nowQueue.length).toBeGreaterThanOrEqual(1)
  })
  return { view, pendingNow: harness.nowQueue[harness.nowQueue.length - 1] }
}

async function editFirstFieldInMode(user: ReturnType<typeof userEvent.setup>, mode: TestMode): Promise<{
  getCombo: () => HTMLElement
  expectedValue: string
}> {
  if (mode === 'solar') {
    const combo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
    await user.click(combo)
    await user.clear(combo)
    await user.type(combo, '2020')
    await user.keyboard('{Enter}')
    return {
      getCombo: () => screen.getByRole('combobox', { name: STRINGS.paipanFieldYear }),
      expectedValue: '2020',
    }
  }
  if (mode === 'lunar') {
    const combo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
    await user.click(combo)
    await user.clear(combo)
    await user.type(combo, '2020')
    await user.keyboard('{Enter}')
    return {
      getCombo: () => screen.getByRole('combobox', { name: STRINGS.paipanFieldYear }),
      expectedValue: '2020',
    }
  }
  const combo = screen.getByRole('combobox', { name: STRINGS.paipanFieldYearPillar })
  await user.click(combo)
  await user.clear(combo)
  await user.type(combo, '甲子')
  await user.keyboard('{Enter}')
  return {
    getCombo: () => screen.getByRole('combobox', { name: STRINGS.paipanFieldYearPillar }),
    expectedValue: '甲子',
  }
}

describe('PaipanPage delayed /api/calendar/now queue and cancellation (ui-021)', () => {
  const matrix: Array<[TestMode, TestTrigger]> = [
    ['solar', 'initial'],
    ['solar', 'manual'],
    ['lunar', 'initial'],
    ['lunar', 'manual'],
    ['ganzhi', 'initial'],
    ['ganzhi', 'manual'],
  ]

  it.each(matrix)(
    '%s (%s): queues submit while /api/calendar/now is delayed, ignores rapid repeat clicks, shows busy state, and runs paipan once on fill',
    async (mode, trigger) => {
      const user = userEvent.setup()
      const harness = createControlledPaipanHarness()
      const { view, pendingNow } = await prepareTrigger(user, harness, mode, trigger)

      const submitBtn = screen.getByRole('button', { name: STRINGS.paipanBtnSubmit })
      // Rapid double-click + form submit while time fetch is still pending
      fireEvent.click(submitBtn)
      fireEvent.click(submitBtn)
      fireEvent.submit(submitBtn.closest('form')!)

      expect(screen.queryByRole('alert')).toBeNull()
      const busyBtn = screen.getByRole('button', { name: STRINGS.paipanBtnSubmitting })
      expect(busyBtn).toBeDisabled()
      expect(harness.paipanCalls).toHaveLength(0)

      // Resolve delayed /api/calendar/now -> auto-runs paipan exactly once
      pendingNow.resolve(jsonResponse(DELAYED_NOW_PAYLOAD))
      await waitFor(() => {
        expect(view.container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
      })
      expect(harness.paipanCalls).toHaveLength(1)
      expect(harness.paipanCalls[0].url).toBe(`/api/paipan/${mode}`)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit })).toBeEnabled()
    },
  )

  it.each(matrix)(
    '%s (%s): keeps fetch error and restores submit button when /api/calendar/now fails during wait',
    async (mode, trigger) => {
      const user = userEvent.setup()
      const harness = createControlledPaipanHarness()
      const { pendingNow } = await prepareTrigger(user, harness, mode, trigger)

      await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmitting })).toBeDisabled()

      pendingNow.resolve(
        jsonResponse({ error: { code: 'bad_request', message: '获取当前时间失败' } }, 500),
      )

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('获取当前时间失败')
      })
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit })).toBeEnabled()
      expect(harness.paipanCalls).toHaveLength(0)
    },
  )

  it.each(matrix)(
    '%s (%s): user editing an input during wait cancels auto-paipan and blocks late /api/calendar/now from overwriting',
    async (mode, trigger) => {
      const user = userEvent.setup()
      const harness = createControlledPaipanHarness()
      const { pendingNow } = await prepareTrigger(user, harness, mode, trigger)

      await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmitting })).toBeDisabled()

      const { getCombo, expectedValue } = await editFirstFieldInMode(user, mode)
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit })).toBeEnabled()

      pendingNow.resolve(jsonResponse(DELAYED_NOW_PAYLOAD))
      await new Promise((r) => setTimeout(r, 40))

      expect(getCombo()).toHaveValue(expectedValue)
      expect(harness.paipanCalls).toHaveLength(0)
    },
  )

  it.each(matrix)(
    '%s (%s): clicking Clear during wait cancels auto-paipan and prevents late /api/calendar/now from refilling',
    async (mode, trigger) => {
      const user = userEvent.setup()
      const harness = createControlledPaipanHarness()
      const { pendingNow } = await prepareTrigger(user, harness, mode, trigger)

      await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmitting })).toBeDisabled()

      await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnClear }))
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit })).toBeEnabled()

      pendingNow.resolve(jsonResponse(DELAYED_NOW_PAYLOAD))
      await new Promise((r) => setTimeout(r, 40))

      const firstLabel = mode === 'ganzhi' ? STRINGS.paipanFieldYearPillar : STRINGS.paipanFieldYear
      expect(screen.getByRole('combobox', { name: firstLabel })).toHaveValue('')
      expect(harness.paipanCalls).toHaveLength(0)
    },
  )

  it.each(matrix)(
    '%s (%s): switching input mode during wait cancels queued auto-paipan',
    async (mode, trigger) => {
      const user = userEvent.setup()
      const harness = createControlledPaipanHarness()
      const { pendingNow } = await prepareTrigger(user, harness, mode, trigger)

      await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmitting })).toBeDisabled()

      await user.click(screen.getByRole('tab', { name: MODE_TAB_LABEL[OTHER_MODE[mode]] }))
      expect(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit })).toBeEnabled()

      pendingNow.resolve(jsonResponse(DELAYED_NOW_PAYLOAD))
      await new Promise((r) => setTimeout(r, 40))

      expect(harness.paipanCalls).toHaveLength(0)
      if (trigger === 'manual') {
        // Switching back confirms the cancelled manual now did not overwrite the original cleared mode
        await user.click(screen.getByRole('tab', { name: MODE_TAB_LABEL[mode] }))
        const firstLabel = mode === 'ganzhi' ? STRINGS.paipanFieldYearPillar : STRINGS.paipanFieldYear
        expect(screen.getByRole('combobox', { name: firstLabel })).toHaveValue('')
      }
    },
  )

  it('auto-clears incomplete-input error once current time finishes filling', async () => {
    const user = userEvent.setup()
    const harness = createControlledPaipanHarness()
    harness.setAutoResolveNow(true)
    render(<PaipanPage api={harness.api} />)

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2025')
    })

    // Clear and click Submit -> incomplete error shows
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnClear }))
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    expect(screen.getByRole('alert')).toHaveTextContent(STRINGS.paipanIncompleteInput)

    // Clicking "当前时间" (delayed) clears the incomplete error and populates time cleanly
    harness.setAutoResolveNow(false)
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnNow }))
    await waitFor(() => {
      expect(harness.nowQueue.length).toBe(1)
    })
    expect(screen.queryByRole('alert')).toBeNull()

    harness.nowQueue[0].resolve(jsonResponse(DELAYED_NOW_PAYLOAD))
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2025')
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
