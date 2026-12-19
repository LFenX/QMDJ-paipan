import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { getLunarYear } from '../../dev/calendar'
import { ApiClient } from '../api/client'
import type { PaipanChart } from '../api/types'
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

describe('PaipanPage interactions', () => {
  it('limits solar days by year/month, sends exact minutes, marks edits stale, and clears cleanly', async () => {
    const user = userEvent.setup()
    let submittedPayload: unknown = null

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/calendar/now') {
        return jsonResponse({
          solar: { year: 2024, month: 2, day: 29, hour: 15, minute: 47 },
          lunar: { year: 2024, month: 1, day: 20, is_leap_month: false, hour: 15, minute: 47 },
        })
      }
      if (url === '/api/paipan/solar') {
        submittedPayload = JSON.parse(String(init?.body))
        return jsonResponse(SAMPLE_CHART)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(<PaipanPage api={api} />)

    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.paipanFieldYear)).toHaveValue('2024')
    })

    // Feb 2024 is a leap year (29 days + 1 placeholder = 30 options)
    const daySelect = screen.getByLabelText(STRINGS.paipanFieldDay) as HTMLSelectElement
    expect(daySelect.options).toHaveLength(30)
    expect(daySelect).toHaveValue('29')

    // Switching year to 2025 clamps Feb 29 -> 28 and reduces options to 28 + placeholder
    await user.selectOptions(screen.getByLabelText(STRINGS.paipanFieldYear), '2025')
    expect(daySelect.options).toHaveLength(29)
    expect(daySelect).toHaveValue('28')

    // Submit preserves exact minute (47)
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnSubmit }))
    await waitFor(() => {
      expect(screen.getByText('阴遁5局-丙申')).toBeInTheDocument()
    })
    expect(submittedPayload).toEqual({
      year: 2025,
      month: 2,
      day: 28,
      hour: 15,
      minute: 47,
    })

    // Editing minute immediately marks the displayed chart stale so old output cannot look fresh
    await user.selectOptions(screen.getByLabelText(STRINGS.paipanFieldMinute), '52')
    expect(screen.getByText(STRINGS.paipanStaleNotice)).toBeInTheDocument()
    expect(screen.getByText(STRINGS.paipanStaleTag)).toBeInTheDocument()

    // Clicking clear empties inputs and removes the old board
    await user.click(screen.getByRole('button', { name: STRINGS.paipanBtnClear }))
    expect(screen.queryByText('阴遁5局-丙申')).not.toBeInTheDocument()
    expect(screen.getByLabelText(STRINGS.paipanFieldYear)).toHaveValue('')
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
      expect(screen.getByLabelText(STRINGS.paipanFieldYear)).toHaveValue('2025')
    })

    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeLunar }))
    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.paipanFieldMonth)).toHaveValue('6:1')
    })
    expect(screen.getByRole('option', { name: '闰六月' })).toBeInTheDocument()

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

    // Switching year from 2025 (leap 6) to 2024 (no leap month) falls back to normal 六月 with notice
    await user.selectOptions(screen.getByLabelText(STRINGS.paipanFieldYear), '2024')
    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.paipanFieldMonth)).toHaveValue('6:0')
    })
    expect(screen.getByText('2024年没有闰六月，已改选六月')).toBeInTheDocument()

    // Switching to 2100 十二月 restricts days strictly to 初一 (1 day + placeholder = 2 options)
    await user.selectOptions(screen.getByLabelText(STRINGS.paipanFieldYear), '2100')
    await waitFor(() => {
      expect(screen.getByRole('option', { name: '十二月' })).toBeInTheDocument()
    })
    await user.selectOptions(screen.getByLabelText(STRINGS.paipanFieldMonth), '12:0')
    const lunarDaySelect = screen.getByLabelText(STRINGS.paipanFieldDay) as HTMLSelectElement
    expect(lunarDaySelect.options).toHaveLength(2)
    expect(lunarDaySelect).toHaveValue('1')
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
        return jsonResponse({ ...SAMPLE_CHART, solar: null, lunar: null })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(<PaipanPage api={api} />)

    await user.click(screen.getByRole('tab', { name: STRINGS.paipanModeGanzhi }))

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
    expect(screen.getByText('阴遁5局-丙申')).toBeInTheDocument()

    // Server 400 error displays verbatim inside input area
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

  it('closes previous FilterSelect dropdown on Tab and Shift+Tab so only one listbox stays open', async () => {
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

    // Tab away completely (Shift+Tab to submit button) -> zero listboxes remain open
    await user.tab({ shift: true })
    expect(screen.queryAllByRole('listbox')).toHaveLength(0)
  })
})
