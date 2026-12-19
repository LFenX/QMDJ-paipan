import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from './api/client'
import type { Account, License, PaipanChart } from './api/types'
import { App } from './App'
import { STRINGS } from './strings'
import {
  SESSION_REFRESH_INITIAL_DELAYS_MS,
  SESSION_REFRESH_INTERVAL_MS,
  useSessionRefresh,
} from './useSessionRefresh'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function makeAccount(patch: Partial<Account> = {}): Account {
  return {
    signed_in: true,
    email: 'demo@example.com',
    avatar: '',
    has_password: true,
    remember: true,
    offline: false,
    last_email: 'demo@example.com',
    ...patch,
  }
}

function makeLicense(patch: Partial<License> = {}): License {
  return {
    state: 'active',
    owner: false,
    label: '测试授权',
    expires_at: 1800000000,
    tail: 'K7MNP',
    problem: '',
    usage: { today_seconds: 600, total_seconds: 3600 },
    ...patch,
  }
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

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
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

function createRefreshAppHarness(initial?: { account?: Partial<Account>; license?: Partial<License> }) {
  let currentAccount = makeAccount(initial?.account)
  let currentLicense = makeLicense(initial?.license)
  const calls: string[] = []

  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    const method = (init?.method || 'GET').toUpperCase()
    calls.push(`${method} ${url}`)

    if (url === '/api/app') {
      return jsonResponse({ version: '0.3.0', account_service_configured: true })
    }
    if (url === '/api/update') {
      return jsonResponse({
        state: 'none',
        during: '',
        message: '',
        current: '0.3.0',
        version: '',
        size: 0,
        done: 0,
        checked_at: 0,
      })
    }
    if (url === '/api/service') {
      return jsonResponse({ running: false, port: 8765, url: '', requests: 0, error: '' })
    }
    if (url === '/api/calendar/now') {
      return jsonResponse({
        solar: { year: 2023, month: 11, day: 4, hour: 15, minute: 30 },
        lunar: { year: 2023, month: 9, day: 21, is_leap_month: false, hour: 15, minute: 30 },
        ganzhi: { year: '癸卯', month: '壬戌', day: '丙寅', hour: '丙申', jieqi: '霜降' },
      })
    }
    if (url === '/api/account') {
      return jsonResponse(currentAccount)
    }
    if (url === '/api/license') {
      if (!currentAccount.signed_in) {
        return jsonResponse({ error: { code: 'sign_in_required', message: '请重新登录' } }, 403)
      }
      return jsonResponse(currentLicense)
    }
    if (url === '/api/paipan/solar' && method === 'POST') {
      if (!currentAccount.signed_in) {
        return jsonResponse({ error: { code: 'sign_in_required', message: '请先登录' } }, 403)
      }
      if (!currentLicense.owner && currentLicense.state !== 'active' && currentLicense.state !== 'off') {
        return jsonResponse({ error: { code: 'license_required', message: '请先激活客户端' } }, 403)
      }
      return jsonResponse(SAMPLE_CHART)
    }
    return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
  })

  return {
    api: new ApiClient({ token: 'tok', fetcher }),
    calls,
    setAccount(patch: Partial<Account>) {
      currentAccount = { ...currentAccount, ...patch }
    },
    setLicense(patch: Partial<License>) {
      currentLicense = {
        ...currentLicense,
        ...patch,
        usage: patch.usage ? { ...currentLicense.usage, ...patch.usage } : currentLicense.usage,
      }
    },
  }
}

describe('后台会话与许可补读（ui-014）', () => {
  afterEach(() => {
    vi.useRealTimers()
    setDocumentVisibility('visible')
    window.history.replaceState(null, '', '/')
  })

  it('启动后按 3 秒、15 秒、每 5 分钟及窗口聚焦补读，隐藏时不读，且始终单请求串行', async () => {
    vi.useFakeTimers()
    setDocumentVisibility('visible')

    const accountCalls: Array<ReturnType<typeof createDeferred<Response>>> = []
    const licenseCalls: Array<ReturnType<typeof createDeferred<Response>>> = []
    let mode: 'immediate' | 'deferred' = 'immediate'

    const fetcher = vi.fn<typeof fetch>((input) => {
      const url = String(input)
      if (mode === 'deferred') {
        const d = createDeferred<Response>()
        if (url === '/api/account') accountCalls.push(d)
        if (url === '/api/license') licenseCalls.push(d)
        return d.promise
      }
      if (url === '/api/account') return Promise.resolve(jsonResponse(makeAccount()))
      if (url === '/api/license') return Promise.resolve(jsonResponse(makeLicense()))
      return Promise.resolve(jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404))
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    const onAccountRefreshed = vi.fn()
    const onLicenseRefreshed = vi.fn()
    const onSignedOut = vi.fn()

    const { unmount } = renderHook(() =>
      useSessionRefresh({
        api,
        enabled: true,
        onAccountRefreshed,
        onLicenseRefreshed,
        onSignedOut,
      }),
    )

    // No extra immediate call at t=0
    await advance(SESSION_REFRESH_INITIAL_DELAYS_MS[0] - 1)
    expect(fetcher).toHaveBeenCalledTimes(0)

    // 3s follow-up: sequential /api/account -> /api/license
    await advance(1)
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual(['/api/account', '/api/license'])

    // 15s follow-up (12s after 3s)
    await advance(SESSION_REFRESH_INITIAL_DELAYS_MS[1] - SESSION_REFRESH_INITIAL_DELAYS_MS[0] - 1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(fetcher).toHaveBeenCalledTimes(4)

    // Steady 5-minute interval
    await advance(SESSION_REFRESH_INTERVAL_MS - 1)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await advance(1)
    expect(fetcher).toHaveBeenCalledTimes(6)

    // Hidden window suppresses both scheduled timer and focus
    setDocumentVisibility('hidden')
    await advance(SESSION_REFRESH_INTERVAL_MS)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(fetcher).toHaveBeenCalledTimes(6)

    // Single-flight + strictly sequential (/api/license waits for /api/account, concurrent triggers ignored)
    mode = 'deferred'
    setDocumentVisibility('visible')
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(accountCalls).toHaveLength(1)
    expect(licenseCalls).toHaveLength(0)

    // Overlapping focus, visibilitychange, and 5-minute timer tick must not launch a second request
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(SESSION_REFRESH_INTERVAL_MS)
    })
    expect(accountCalls).toHaveLength(1)
    expect(licenseCalls).toHaveLength(0)

    // Resolving /api/account now starts /api/license
    await act(async () => {
      accountCalls[0].resolve(jsonResponse(makeAccount({ offline: true })))
      await Promise.resolve()
    })
    expect(licenseCalls).toHaveLength(1)
    expect(onAccountRefreshed).toHaveBeenLastCalledWith(expect.objectContaining({ offline: true }))

    // Focus while /api/license is still pending is also ignored
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(accountCalls).toHaveLength(1)
    expect(licenseCalls).toHaveLength(1)

    await act(async () => {
      licenseCalls[0].resolve(jsonResponse(makeLicense({ usage: { today_seconds: 1200, total_seconds: 7200 } })))
      await Promise.resolve()
    })
    expect(onLicenseRefreshed).toHaveBeenLastCalledWith(
      expect.objectContaining({ usage: { today_seconds: 1200, total_seconds: 7200 } }),
    )

    // Cleanup stops all timers and listeners
    mode = 'immediate'
    const countBeforeUnmount = fetcher.mock.calls.length
    unmount()
    await advance(SESSION_REFRESH_INTERVAL_MS * 2)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(fetcher.mock.calls.length).toBe(countBeforeUnmount)
  })

  it('补读到 offline 与时长变化时只更新标记和设置页，不清空正在输入的内容和已排出的盘', async () => {
    vi.useFakeTimers()
    const harness = createRefreshAppHarness({
      account: { offline: false },
      license: { state: 'active', usage: { today_seconds: 600, total_seconds: 3600 } },
    })

    const { container } = render(<App token="tok" client={harness.api} />)
    await advance(0)

    // Generate a chart and type an unsaved draft value into the solar year input
    const main = screen.getByRole('main')
    const submitBtn = within(main).getByRole('button', { name: STRINGS.paipanBtnSubmit })
    await act(async () => {
      fireEvent.click(submitBtn)
      await Promise.resolve()
    })
    await advance(0)
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    expect(screen.getByText('二〇二三年九月廿一')).toBeInTheDocument()

    const yearInput = screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })
    fireEvent.change(yearInput, { target: { value: '2028' } })
    expect(yearInput).toHaveValue('2028')
    expect(screen.queryByText(STRINGS.statusOffline)).toBeNull()

    // Backend finishes async check and marks account offline + updates usage duration
    harness.setAccount({ offline: true })
    harness.setLicense({ usage: { today_seconds: 1800, total_seconds: 9000 } })

    // 3s follow-up updates TopBar offline tag without clearing the chart or draft input
    await advance(3_000)
    const topBar = screen.getByRole('banner', { name: STRINGS.topBarAria })
    expect(within(topBar).getByText(STRINGS.statusOffline)).toBeInTheDocument()
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2028')

    // Settings reflects both offline status and refreshed usage duration, and keeps draft password input intact
    fireEvent.click(within(topBar).getByRole('button', { name: STRINGS.navSettings }))
    expect(screen.getByText(STRINGS.settingsOfflineNote)).toBeInTheDocument()
    expect(screen.getByText('30 分')).toBeInTheDocument()
    expect(screen.getByText('2 小时 30 分')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: STRINGS.settingsChangePasswordBtn }))
    const pwdDraft = screen.getByLabelText(STRINGS.settingsNewPasswordLabel)
    fireEvent.change(pwdDraft, { target: { value: 'draft-pass-99' } })

    // 15s follow-up recovers online status; neither Settings draft nor Paipan chart/draft is cleared
    harness.setAccount({ offline: false })
    await advance(12_000)
    expect(within(topBar).queryByText(STRINGS.statusOffline)).toBeNull()
    expect(screen.queryByText(STRINGS.settingsOfflineNote)).toBeNull()
    expect(screen.getByLabelText(STRINGS.settingsNewPasswordLabel)).toHaveValue('draft-pass-99')

    fireEvent.click(within(topBar).getByRole('button', { name: STRINGS.navPaipan }))
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    expect(screen.getByRole('combobox', { name: STRINGS.paipanFieldYear })).toHaveValue('2028')
  })

  it('使用中被收回时补读仅更新设置页，盘留在屏幕上，下一次排盘才进入激活页', async () => {
    vi.useFakeTimers()
    const harness = createRefreshAppHarness({
      license: { state: 'active', usage: { today_seconds: 600, total_seconds: 3600 } },
    })

    const { container } = render(<App token="tok" client={harness.api} />)
    await advance(0)

    // Generate chart first
    const main = screen.getByRole('main')
    await act(async () => {
      fireEvent.click(within(main).getByRole('button', { name: STRINGS.paipanBtnSubmit }))
      await Promise.resolve()
    })
    await advance(0)
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')

    // License gets revoked in the background
    harness.setLicense({
      state: 'revoked',
      problem: '管理员已收回该激活码',
      usage: { today_seconds: 2400, total_seconds: 10800 },
    })

    await advance(3_000)

    // PaipanPage and the existing chart stay on screen (must NOT jump to ActivationPage)
    expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')
    expect(screen.queryByRole('heading', { name: STRINGS.licensePageTitleRevoked })).toBeNull()

    // SettingsPage immediately shows the revoked state, problem notice, and updated duration
    const topBar = screen.getByRole('banner', { name: STRINGS.topBarAria })
    fireEvent.click(within(topBar).getByRole('button', { name: STRINGS.navSettings }))
    expect(screen.getByText(STRINGS.settingsLicenseStateRevoked)).toBeInTheDocument()
    expect(screen.getByText('管理员已收回该激活码')).toBeInTheDocument()
    expect(screen.getByText('40 分')).toBeInTheDocument()
    expect(screen.getByText('3 小时')).toBeInTheDocument()

    // Switching back to Paipan still keeps the chart on screen until the next paipan action
    fireEvent.click(within(topBar).getByRole('button', { name: STRINGS.navPaipan }))
    expect(container.querySelector('[data-field="ju-name"]')).toHaveTextContent('阴遁中五局')

    // Submitting paipan now returns 403 license_required and opens ActivationPage
    await act(async () => {
      fireEvent.click(within(main).getByRole('button', { name: STRINGS.paipanBtnSubmit }))
      await Promise.resolve()
    })
    await advance(0)
    expect(screen.getByRole('heading', { name: STRINGS.licensePageTitleRevoked })).toBeInTheDocument()
  })

  it('补读发现登录失效时回到登录页并保留上次邮箱，且不再继续读许可或后台轮询', async () => {
    vi.useFakeTimers()
    const harness = createRefreshAppHarness({
      account: { signed_in: true, email: 'demo@example.com', last_email: 'demo@example.com' },
      license: { state: 'active' },
    })

    render(<App token="tok" client={harness.api} />)
    await advance(0)
    expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()

    // Session expires asynchronously on the backend
    harness.setAccount({ signed_in: false, email: '', avatar: '', offline: false, last_email: 'demo@example.com' })
    const callsBefore = harness.calls.length

    await advance(3_000)

    expect(screen.getByRole('heading', { name: STRINGS.authPageTitle })).toBeInTheDocument()
    expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveValue('demo@example.com')

    // Must not call /api/license after /api/account already reported signed_in: false
    const callsDuring = harness.calls.slice(callsBefore)
    expect(callsDuring).toContain('GET /api/account')
    expect(callsDuring).not.toContain('GET /api/license')

    // No further session refresh requests while signed out
    const callsAfterSignOut = harness.calls.length
    await advance(SESSION_REFRESH_INTERVAL_MS)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    const callsWhileSignedOut = harness.calls
      .slice(callsAfterSignOut)
      .filter((entry) => entry === 'GET /api/account' || entry === 'GET /api/license')
    expect(callsWhileSignedOut).toEqual([])
  })

  it('激活页等待核对时若后台补读恢复为有效许可，会自动解锁排盘页', async () => {
    vi.useFakeTimers()
    const harness = createRefreshAppHarness({
      license: { state: 'stale', problem: '暂时连不上激活服务，请联网后核对' },
    })

    render(<App token="tok" client={harness.api} />)
    await advance(0)
    expect(screen.getByRole('heading', { name: STRINGS.licensePageTitleStale })).toBeInTheDocument()

    harness.setLicense({ state: 'active', problem: '' })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
    })
    await advance(0)

    expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
  })
})
