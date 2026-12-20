import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MockOfficialApiService } from '../../dev/mockOfficial'
import type { MockOfficialConfigPatch } from '../../dev/mockOfficial'
import { MockApiService } from '../../dev/mockService'
import { ApiClient } from '../api/client'
import type { OfficialApiKey } from '../api/types'
import { formatBeijingDateTime } from '../licenseFormat'
import { STRINGS } from '../strings'
import { API_TAB_STORAGE_KEY, ApiServiceControl } from './ApiServiceControl'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function createServiceHarness(
  initialService?: Parameters<MockApiService['applyConfig']>[0],
  initialOfficial?: MockOfficialConfigPatch,
) {
  const mock = new MockApiService()
  if (initialService) mock.applyConfig(initialService)
  const official = new MockOfficialApiService(initialOfficial)
  const calls: Array<{ method: string; url: string; body?: unknown }> = []

  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    const method = (init?.method || 'GET').toUpperCase()
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
    calls.push({ method, url, body })

    if (url === '/api/service' && method === 'GET') {
      return jsonResponse(mock.getStatus(), 200)
    }
    if (url === '/api/service/start' && method === 'POST') {
      const out = mock.start(body ?? {})
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/service/stop' && method === 'POST') {
      const out = mock.stop()
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/service/open' && method === 'POST') {
      const out = mock.open()
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/service/concurrency' && method === 'POST') {
      const out = mock.setConcurrency(body ?? {})
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/official' && method === 'GET') {
      const out = official.list()
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/official/keys' && method === 'POST') {
      const out = official.create(body ?? {})
      return jsonResponse(out.body, out.status)
    }
    const delMatch = method === 'POST' ? url.match(/^\/api\/official\/keys\/([^/]+)\/delete$/) : null
    if (delMatch) {
      const out = official.delete(decodeURIComponent(delMatch[1]))
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/official/open' && method === 'POST') {
      const out = official.open()
      return jsonResponse(out.body, out.status)
    }
    return jsonResponse({ error: { code: 'not_found', message: '没有这个接口' } }, 404)
  })

  const onBadToken = vi.fn()
  const onSignInRequired = vi.fn()
  const onLicenseRequired = vi.fn()
  const api = new ApiClient({
    token: 'tok',
    fetcher,
    onBadToken,
    onSignInRequired,
    onLicenseRequired,
  })

  return { mock, official, calls, fetcher, api, onBadToken, onSignInRequired, onLicenseRequired }
}

function makeSampleKeys(count: number): OfficialApiKey[] {
  const base = Date.UTC(2026, 11, 19, 10, 30)
  return Array.from({ length: count }, (_, idx) => ({
    id: `key-${idx + 1}`,
    name: idx === 0 ? '批量排盘脚本' : `测试密钥 ${idx + 1}`,
    tail: idx === 0 ? 'x7Qa' : `k${idx + 1}Pz`,
    created_at: base - idx * 86_400_000,
    last_used: idx === 0 ? base : 0,
    calls: idx === 0 ? 128 : 0,
  }))
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe('ApiServiceControl (local API tab preserved)', () => {
  it('toggles service on and off, copies running address, and opens docs via POST /api/service/open', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { api, mock } = createServiceHarness({ running: false, port: 8765, requests: 0 })
    render(<ApiServiceControl api={api} />)

    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') })
    await user.click(trigger)

    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    await user.click(within(panel).getByRole('tab', { name: STRINGS.apiTabLocal }))

    expect(within(panel).getByText(STRINGS.apiServiceAddrStopped)).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceCopy })).toBeDisabled()
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceOpenDocs })).toBeDisabled()

    // Toggle ON -> starts on saved port 8765
    const sw = within(panel).getByRole('switch', { name: STRINGS.apiServiceToggleAria })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await user.click(sw)

    await waitFor(() => {
      expect(sw).toHaveAttribute('aria-checked', 'true')
    })
    expect(within(panel).getByText('http://127.0.0.1:8765')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') })).toBeInTheDocument()

    // Copy address
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceCopy }))
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:8765')
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()

    // Open docs
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceOpenDocs }))
    await waitFor(() => {
      expect(mock.openCount).toBe(1)
    })

    // Toggle OFF -> stops service
    await user.click(sw)
    await waitFor(() => {
      expect(sw).toHaveAttribute('aria-checked', 'false')
    })
    expect(within(panel).getByText(STRINGS.apiServiceAddrStopped)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') })).toBeInTheDocument()
  })

  it('applies port change only after clicking Apply and keeps existing service running on port_in_use or invalid_port', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(API_TAB_STORAGE_KEY, 'local')
    const { api, calls } = createServiceHarness({
      running: true,
      port: 8765,
      requests: 12,
      busy_ports: [8766],
    })
    render(<ApiServiceControl api={api} />)

    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('running') })
    await user.click(trigger)
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    const portInput = within(panel).getByLabelText(STRINGS.apiServicePortLabel)
    const applyBtn = within(panel).getByRole('button', { name: STRINGS.apiServicePortApply })

    expect(portInput).toHaveValue('8765')
    expect(applyBtn).toBeDisabled()

    await user.clear(portInput)
    await user.type(portInput, '8766')
    expect(applyBtn).toBeEnabled()
    expect(calls.filter((c) => c.url === '/api/service/start')).toHaveLength(0)

    await user.click(applyBtn)
    const portErr = await within(panel).findByRole('alert')
    expect(portErr).toHaveTextContent('端口 8766 已被占用或不可用，请换一个端口')
    expect(portInput).toHaveAttribute('aria-invalid', 'true')
    expect(portInput).toHaveAttribute('aria-describedby', portErr.id)
    expect(within(panel).getByRole('switch')).toHaveAttribute('aria-checked', 'true')
    expect(within(panel).getByText('http://127.0.0.1:8765')).toBeInTheDocument()

    await user.clear(portInput)
    await user.type(portInput, '80')
    await user.click(applyBtn)
    await waitFor(() => {
      expect(within(panel).getByRole('alert')).toHaveTextContent('端口必须是 1024 到 65535 的整数')
    })
    expect(within(panel).getByText('http://127.0.0.1:8765')).toBeInTheDocument()

    await user.clear(portInput)
    await user.type(portInput, 'abc')
    await user.click(applyBtn)
    expect(within(panel).getByRole('alert')).toHaveTextContent(STRINGS.apiServicePortInvalid)

    await user.clear(portInput)
    await user.type(portInput, '9001')
    await user.click(applyBtn)
    await waitFor(() => {
      expect(within(panel).getByText('http://127.0.0.1:9001')).toBeInTheDocument()
    })
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(applyBtn).toBeDisabled()
  })

  it('shows startup failure when previously enabled service failed to bind and recovers after changing port', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(API_TAB_STORAGE_KEY, 'local')
    const { api } = createServiceHarness({
      running: false,
      port: 8765,
      requests: 0,
      error: '端口 8765 已被占用或不可用，请换一个端口',
      busy_ports: [8765],
    })
    render(<ApiServiceControl api={api} />)

    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('error') })
    expect(trigger).toHaveAttribute('title', STRINGS.apiServiceBtnErrorTitle('端口 8765 已被占用或不可用，请换一个端口'))
    await user.click(trigger)

    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(within(panel).getByRole('alert')).toHaveTextContent('端口 8765 已被占用或不可用，请换一个端口')
    expect(within(panel).getByRole('switch')).toHaveAttribute('aria-checked', 'false')

    const portInput = within(panel).getByLabelText(STRINGS.apiServicePortLabel)
    await user.clear(portInput)
    await user.type(portInput, '8770')
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServicePortApply }))

    await waitFor(() => {
      expect(within(panel).getByText('http://127.0.0.1:8770')).toBeInTheDocument()
    })
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') })).toBeInTheDocument()
  })

  it('polls GET /api/service every 2s only while open on local tab without clobbering port input, and stops on close', async () => {
    vi.useFakeTimers()
    try {
      window.localStorage.setItem(API_TAB_STORAGE_KEY, 'local')
      const { api, mock, calls } = createServiceHarness({ running: true, port: 8765, requests: 3 })
      const { rerender } = render(<ApiServiceControl api={api} active />)

      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(2)
      expect(screen.getByText('3 次')).toBeInTheDocument()

      const portInput = screen.getByLabelText(STRINGS.apiServicePortLabel)
      fireEvent.change(portInput, { target: { value: '9123' } })
      mock.applyConfig({ requests: 7 })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(3)
      expect(screen.getByText('7 次')).toBeInTheDocument()
      expect(portInput).toHaveValue('9123')

      // Switching to Official API pauses local polling
      fireEvent.click(screen.getByRole('tab', { name: STRINGS.apiTabOfficial }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000)
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(3)

      // Switching back resumes local polling
      fireEvent.click(screen.getByRole('tab', { name: STRINGS.apiTabLocal }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      const afterResume = calls.filter((c) => c.url === '/api/service').length
      expect(afterResume).toBe(4)

      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(afterResume)

      fireEvent.click(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      const beforeHide = calls.filter((c) => c.url === '/api/service').length

      rerender(<ApiServiceControl api={api} active={false} />)
      expect(screen.queryByRole('dialog')).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/service')).toHaveLength(beforeHide)
    } finally {
      vi.useRealTimers()
    }
  })

  it('displays open_failed error in panel and hides control gracefully when backend returns 404', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(API_TAB_STORAGE_KEY, 'local')
    const { api } = createServiceHarness({ running: true, port: 8765, open_failed: true })
    const first = render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceOpenDocs }))
    await waitFor(() => {
      expect(within(panel).getByRole('alert')).toHaveTextContent('无法打开浏览器，请复制服务地址访问')
    })
    first.unmount()

    const notFoundApi = new ApiClient({
      token: 'tok',
      fetcher: vi.fn<typeof fetch>(async () =>
        jsonResponse({ error: { code: 'not_found', message: '没有这个接口' } }, 404),
      ),
    })
    render(<ApiServiceControl api={notFoundApi} />)
    await waitFor(() => {
      expect(screen.queryByRole('button')).toBeNull()
    })
  })

  it('adjusts local concurrency via Enter, blur, and Reset Default even when stopped, warns above cores, and hides on Official tab or old backends (ui-020)', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(API_TAB_STORAGE_KEY, 'local')
    const { api, calls, mock } = createServiceHarness({
      running: false,
      port: 8765,
      concurrency: 4,
      cores: 16,
    })
    const view = render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })

    // Default value 4: shows label, unlimited note, cores hint; hides Reset Default and >cores warning
    const input = within(panel).getByLabelText(STRINGS.apiServiceConcurrencyLabel)
    expect(input).toHaveValue('4')
    expect(within(panel).getByText(STRINGS.apiServiceUnlimitedNote)).toBeInTheDocument()
    expect(within(panel).getByText(STRINGS.apiServiceConcurrencyHint(16, false))).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: STRINGS.apiServiceConcurrencyReset })).toBeNull()
    expect(within(panel).queryByText(STRINGS.apiServiceConcurrencyOverCores)).toBeNull()

    // Official tab does NOT show local concurrency control
    await user.click(within(panel).getByRole('tab', { name: STRINGS.apiTabOfficial }))
    expect(within(panel).queryByLabelText(STRINGS.apiServiceConcurrencyLabel)).toBeNull()
    expect(within(panel).queryByText(STRINGS.apiServiceUnlimitedNote)).toBeNull()
    await user.click(within(panel).getByRole('tab', { name: STRINGS.apiTabLocal }))

    // Enter saves immediately even while service is stopped (no service restart)
    const input2 = within(panel).getByLabelText(STRINGS.apiServiceConcurrencyLabel)
    await user.clear(input2)
    await user.type(input2, '12{Enter}')
    await waitFor(() => {
      expect(calls.filter((c) => c.url === '/api/service/concurrency')).toHaveLength(1)
    })
    expect(calls.filter((c) => c.url === '/api/service/concurrency')[0].body).toEqual({ concurrency: 12 })
    expect(calls.filter((c) => c.url === '/api/service/start')).toHaveLength(0)
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceConcurrencyReset })).toBeInTheDocument()

    // Blur saves value above cores (> 16), allows saving, and shows memory/speed warning
    await user.clear(input2)
    await user.type(input2, '24')
    fireEvent.blur(input2)
    await waitFor(() => {
      expect(calls.filter((c) => c.url === '/api/service/concurrency')).toHaveLength(2)
    })
    expect(calls.filter((c) => c.url === '/api/service/concurrency')[1].body).toEqual({ concurrency: 24 })
    expect(within(panel).getByText(STRINGS.apiServiceConcurrencyOverCores)).toBeInTheDocument()

    // Server error shows server Chinese message and reverts input back to previous value (24)
    mock.applyConfig({
      concurrency_error: { status: 500, code: 'storage_error', message: '配置写入失败，请稍后重试' },
    })
    await user.clear(input2)
    await user.type(input2, '8{Enter}')
    await waitFor(() => {
      expect(within(panel).getByRole('alert')).toHaveTextContent('配置写入失败，请稍后重试')
    })
    expect(input2).toHaveValue('24')

    // Clear error and click Reset Default -> saves 4 and hides Reset Default + warning
    mock.applyConfig({ concurrency_error: null })
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceConcurrencyReset }))
    await waitFor(() => {
      expect(input2).toHaveValue('4')
    })
    expect(within(panel).queryByRole('button', { name: STRINGS.apiServiceConcurrencyReset })).toBeNull()
    expect(within(panel).queryByText(STRINGS.apiServiceConcurrencyOverCores)).toBeNull()
    view.unmount()

    // Android wording uses "这台设备"
    const androidHarness = createServiceHarness({ running: false, concurrency: 4, cores: 8 })
    const androidView = render(<ApiServiceControl api={androidHarness.api} platform="android" />)
    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const androidPanel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(within(androidPanel).getByText(STRINGS.apiServiceConcurrencyHint(8, true))).toBeInTheDocument()
    androidView.unmount()

    // Old backend omitting concurrency hides the entire section
    const oldHarness = createServiceHarness({ running: true, port: 8765, omit_concurrency: true })
    render(<ApiServiceControl api={oldHarness.api} />)
    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
    const oldPanel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(within(oldPanel).queryByLabelText(STRINGS.apiServiceConcurrencyLabel)).toBeNull()
    expect(oldPanel.querySelector('[data-field="service-concurrency-section"]')).toBeNull()
  })

  it('debounces rapid +/- stepper clicks into a single POST with only the final concurrency value (ui-020)', async () => {
    vi.useFakeTimers()
    try {
      window.localStorage.setItem(API_TAB_STORAGE_KEY, 'local')
      const { api, calls } = createServiceHarness({
        running: true,
        port: 8765,
        concurrency: 4,
        cores: 16,
      })
      render(<ApiServiceControl api={api} />)

      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      fireEvent.click(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
      const incBtn = within(panel).getByRole('button', { name: STRINGS.apiServiceConcurrencyInc })
      const decBtn = within(panel).getByRole('button', { name: STRINGS.apiServiceConcurrencyDec })
      const input = within(panel).getByLabelText(STRINGS.apiServiceConcurrencyLabel)

      // Rapid clicks: 4 -> 5 -> 6 -> 7 -> 8 -> 7
      fireEvent.click(incBtn)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60)
      })
      fireEvent.click(incBtn)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60)
      })
      fireEvent.click(incBtn)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60)
      })
      fireEvent.click(incBtn)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60)
      })
      fireEvent.click(decBtn)

      expect(input).toHaveValue('7')
      // Still debouncing: zero POST requests sent so far
      expect(calls.filter((c) => c.url === '/api/service/concurrency')).toHaveLength(0)

      // After debounce settles, exactly ONE POST is sent with concurrency: 7
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300)
        await Promise.resolve()
        await Promise.resolve()
      })
      const posts = calls.filter((c) => c.url === '/api/service/concurrency')
      expect(posts).toHaveLength(1)
      expect(posts[0].body).toEqual({ concurrency: 7 })
      expect(input).toHaveValue('7')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ApiServiceControl (Official API tab, ui-017)', () => {
  it('remembers last selected tab across remounts and keeps footer green dot tied strictly to local service', async () => {
    const user = userEvent.setup()
    const { api } = createServiceHarness(
      { running: false, port: 8765 },
      { keys: makeSampleKeys(2) },
    )
    const first = render(<ApiServiceControl api={api} />)

    // Even with 2 official keys active, trigger dot stays stopped because local service is off.
    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') })
    await user.click(trigger)

    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    const officialTab = within(panel).getByRole('tab', { name: STRINGS.apiTabOfficial })
    const localTab = within(panel).getByRole('tab', { name: STRINGS.apiTabLocal })
    expect(officialTab).toHaveAttribute('aria-selected', 'true')
    expect(localTab).toHaveAttribute('aria-selected', 'false')

    await user.click(localTab)
    expect(localTab).toHaveAttribute('aria-selected', 'true')
    expect(window.localStorage.getItem(API_TAB_STORAGE_KEY)).toBe('local')

    first.unmount()

    // Remount remembers Local API tab; switching back to Official API persists 'official'.
    render(<ApiServiceControl api={api} />)
    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel2 = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(within(panel2).getByRole('tab', { name: STRINGS.apiTabLocal })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await user.click(within(panel2).getByRole('tab', { name: STRINGS.apiTabOfficial }))
    expect(window.localStorage.getItem(API_TAB_STORAGE_KEY)).toBe('official')
  })

  it('renders empty state, copies https://qmdj.lfen.ink, and opens official docs', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { api, official } = createServiceHarness({ running: false }, { keys: [] })
    render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })

    expect(within(panel).getByText(STRINGS.officialApiDesc)).toBeInTheDocument()
    expect(within(panel).getByText('https://qmdj.lfen.ink')).toBeInTheDocument()
    expect(await within(panel).findByText(STRINGS.officialApiEmpty)).toBeInTheDocument()

    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceCopy }))
    expect(writeText).toHaveBeenCalledWith('https://qmdj.lfen.ink')
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()

    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiOpenDocs }))
    await waitFor(() => {
      expect(official.openCount).toBe(1)
    })
  })

  it('lists two keys with masked tail, Beijing last-used time or never-used label, and total calls', async () => {
    const user = userEvent.setup()
    const keys = makeSampleKeys(2)
    const { api } = createServiceHarness({ running: false }, { keys })
    render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })

    expect(await within(panel).findByText('批量排盘脚本')).toBeInTheDocument()
    expect(within(panel).getByText('qmdj-sk-…x7Qa')).toBeInTheDocument()
    expect(
      within(panel).getByText(STRINGS.officialApiLastUsed(formatBeijingDateTime(keys[0].last_used))),
    ).toBeInTheDocument()
    expect(within(panel).getByText('累计 128 次')).toBeInTheDocument()

    expect(within(panel).getByText('测试密钥 2')).toBeInTheDocument()
    expect(within(panel).getByText('qmdj-sk-…k2Pz')).toBeInTheDocument()
    expect(within(panel).getByText(STRINGS.officialApiLastUsed(STRINGS.officialApiNeverUsed))).toBeInTheDocument()
    expect(within(panel).getByText('累计 0 次')).toBeInTheDocument()
  })

  it('creates a key, shows secret once in memory only, guards uncopied close, and clears secret on close', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { api } = createServiceHarness({ running: false }, { keys: [] })
    render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })

    await user.click(await within(panel).findByRole('button', { name: STRINGS.officialApiCreateBtn }))
    const nameInput = within(panel).getByLabelText(STRINGS.officialApiNameLabel)

    // Empty name rejected locally
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiCreateSubmitBtn }))
    expect(within(panel).getByRole('alert')).toHaveTextContent(STRINGS.officialApiNameInvalid)

    // Valid name creates key and reveals full secret once
    await user.type(nameInput, '日常排盘助手')
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiCreateSubmitBtn }))

    const secretEl = await within(panel).findByText(/^qmdj-sk-[A-Za-z0-9_-]{43}$/)
    const fullSecret = secretEl.textContent ?? ''
    expect(within(panel).getByText(STRINGS.officialApiFreshTitle)).toBeInTheDocument()

    // Full key never touches localStorage, sessionStorage, or URL
    expect(JSON.stringify(window.localStorage)).not.toContain(fullSecret)
    expect(JSON.stringify(window.sessionStorage)).not.toContain(fullSecret)
    expect(window.location.href).not.toContain(fullSecret)

    // Trying to close or switch tabs before copying requires extra confirmation
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiFreshCloseBtn }))
    expect(within(panel).getByText(STRINGS.officialApiFreshDiscardWarn)).toBeInTheDocument()
    expect(within(panel).getByText(fullSecret)).toBeInTheDocument()

    // Going back to copy cancels warning
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiFreshBackToCopy }))
    expect(within(panel).queryByText(STRINGS.officialApiFreshDiscardWarn)).toBeNull()

    // Pressing Escape before copying also asks confirmation instead of silently dropping secret
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(within(panel).getByText(STRINGS.officialApiFreshDiscardWarn)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })).toBeInTheDocument()

    // Copy secret -> closing immediately wipes secret with no extra prompt
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiFreshCopyBtn }))
    expect(writeText).toHaveBeenCalledWith(fullSecret)
    expect(within(panel).getByRole('button', { name: STRINGS.officialApiFreshCopiedBtn })).toBeInTheDocument()

    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiFreshCloseBtn }))
    expect(within(panel).queryByText(fullSecret)).toBeNull()
    expect(within(panel).queryByText(STRINGS.officialApiFreshTitle)).toBeNull()
    expect(within(panel).getByText('日常排盘助手')).toBeInTheDocument()
  })

  it('allows confirmed discard of an uncopied key when switching tabs or closing', async () => {
    const user = userEvent.setup()
    const { api } = createServiceHarness({ running: false }, { keys: [] })
    render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    await user.click(await within(panel).findByRole('button', { name: STRINGS.officialApiCreateBtn }))
    await user.type(within(panel).getByLabelText(STRINGS.officialApiNameLabel), '临时测试')
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiCreateSubmitBtn }))

    const secretEl = await within(panel).findByText(/^qmdj-sk-[A-Za-z0-9_-]{43}$/)
    const fullSecret = secretEl.textContent ?? ''

    // Attempt to switch to Local API before copying -> prompts confirmation
    await user.click(within(panel).getByRole('tab', { name: STRINGS.apiTabLocal }))
    expect(within(panel).getByText(STRINGS.officialApiFreshDiscardWarn)).toBeInTheDocument()
    expect(within(panel).getByRole('tab', { name: STRINGS.apiTabOfficial })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    // Confirming discard clears secret and completes tab switch
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiFreshConfirmDiscard }))
    expect(within(panel).getByRole('tab', { name: STRINGS.apiTabLocal })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.queryByText(fullSecret)).toBeNull()
  })

  it('requires confirmation with 5-minute notice before deleting a key and disables create at 5 keys', async () => {
    const user = userEvent.setup()
    const { api, calls } = createServiceHarness({ running: false }, { keys: makeSampleKeys(5) })
    render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })

    // At 5 keys, create button is disabled with clear explanation
    const createBtn = await within(panel).findByRole('button', { name: STRINGS.officialApiCreateBtn })
    expect(createBtn).toBeDisabled()
    expect(within(panel).getByText(STRINGS.officialApiLimitHint)).toBeInTheDocument()

    // Click Delete -> shows 5-minute confirmation without sending delete request yet
    await user.click(within(panel).getByRole('button', { name: '删除 批量排盘脚本' }))
    expect(
      within(panel).getByText(/使用这个密钥的程序会在 5 分钟内无法调用/),
    ).toBeInTheDocument()
    expect(calls.filter((c) => c.url.endsWith('/delete'))).toHaveLength(0)

    // Cancel preserves key
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiCancelBtn }))
    expect(within(panel).queryByText(/5 分钟内无法调用/)).toBeNull()
    expect(within(panel).getByText('批量排盘脚本')).toBeInTheDocument()

    // Confirm delete removes key and re-enables Create button
    await user.click(within(panel).getByRole('button', { name: '删除 批量排盘脚本' }))
    await user.click(within(panel).getByRole('button', { name: STRINGS.officialApiDeleteConfirmBtn }))
    await waitFor(() => {
      expect(within(panel).queryByText('批量排盘脚本')).toBeNull()
    })
    expect(calls.filter((c) => c.url === '/api/official/keys/key-1/delete')).toHaveLength(1)
    expect(within(panel).getByRole('button', { name: STRINGS.officialApiCreateBtn })).toBeEnabled()
  })

  it('shows distinct actionable states for offline, sign_in_required, and license_required without global redirect', async () => {
    const user = userEvent.setup()

    // 1. Offline / network_error with Retry recovery
    const offlineHarness = createServiceHarness({ running: false }, { error: 'network_error' })
    const r1 = render(<ApiServiceControl api={offlineHarness.api} />)
    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel1 = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(await within(panel1).findByText(STRINGS.officialApiOfflineTitle)).toBeInTheDocument()
    expect(within(panel1).getByText(STRINGS.officialApiOfflineDesc)).toBeInTheDocument()

    // Recover network and click Retry
    offlineHarness.official.applyConfig({ error: '', keys: makeSampleKeys(1) })
    await user.click(within(panel1).getByRole('button', { name: STRINGS.officialApiRetryAction }))
    expect(await within(panel1).findByText('批量排盘脚本')).toBeInTheDocument()
    r1.unmount()

    // 2. Not signed in (403 sign_in_required) — must NOT trigger global onSignInRequired
    const onRequireSignIn = vi.fn()
    const signInHarness = createServiceHarness({ running: false }, { error: 'sign_in_required' })
    const r2 = render(
      <ApiServiceControl api={signInHarness.api} onRequireSignIn={onRequireSignIn} />,
    )
    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel2 = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(await within(panel2).findByText(STRINGS.officialApiSignInTitle)).toBeInTheDocument()
    expect(within(panel2).getByText(STRINGS.officialApiSignInDesc)).toBeInTheDocument()
    expect(signInHarness.onSignInRequired).not.toHaveBeenCalled()
    await user.click(within(panel2).getByRole('button', { name: STRINGS.officialApiSignInAction }))
    expect(onRequireSignIn).toHaveBeenCalledTimes(1)
    r2.unmount()

    // 3. Not activated (403 license_required) — must NOT trigger global onLicenseRequired
    const onOpenSettings = vi.fn()
    const licenseHarness = createServiceHarness({ running: false }, { error: 'license_required' })
    render(<ApiServiceControl api={licenseHarness.api} onOpenSettings={onOpenSettings} />)
    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
    const panel3 = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(await within(panel3).findByText(STRINGS.officialApiLicenseTitle)).toBeInTheDocument()
    expect(within(panel3).getByText(STRINGS.officialApiLicenseDesc)).toBeInTheDocument()
    expect(licenseHarness.onLicenseRequired).not.toHaveBeenCalled()
    await user.click(within(panel3).getByRole('button', { name: STRINGS.officialApiLicenseAction }))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('silently refreshes official key counts every 10s while visible, refreshes immediately on visibilitychange, preserves focus/input/freshKey, and keeps old counts on error (ui-019)', async () => {
    vi.useFakeTimers()
    const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    let visibility: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })

    try {
      const keys = makeSampleKeys(2)
      const { api, official, calls } = createServiceHarness({ running: false }, { keys })
      render(<ApiServiceControl api={api} active />)

      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      // Open panel on Official API tab -> initial fetch
      fireEvent.click(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
      expect(within(panel).getByText('累计 128 次')).toBeInTheDocument()
      expect(calls.filter((c) => c.url === '/api/official')).toHaveLength(1)

      // Open create form and type a draft name while focused
      fireEvent.click(within(panel).getByRole('button', { name: STRINGS.officialApiCreateBtn }))
      const nameInput = within(panel).getByLabelText(STRINGS.officialApiNameLabel)
      nameInput.focus()
      fireEvent.change(nameInput, { target: { value: '正在输入的名称' } })
      expect(document.activeElement).toBe(nameInput)

      // 10s passes while visible -> silent refresh updates calls & last_used without losing focus or draft
      const usedAt1 = Date.UTC(2026, 11, 20, 11, 15)
      official.bumpCalls('key-1', 5, usedAt1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/official')).toHaveLength(2)
      expect(within(panel).getByText('累计 133 次')).toBeInTheDocument()
      expect(
        within(panel).getByText(STRINGS.officialApiLastUsed(formatBeijingDateTime(usedAt1))),
      ).toBeInTheDocument()
      expect(nameInput).toHaveValue('正在输入的名称')
      expect(document.activeElement).toBe(nameInput)

      // Submit create -> fresh one-time key appears; subsequent silent refresh must NOT clear freshKey
      fireEvent.click(within(panel).getByRole('button', { name: STRINGS.officialApiCreateSubmitBtn }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      const freshSecret = within(panel).getByText(/^qmdj-sk-[A-Za-z0-9_-]{43}$/).textContent ?? ''
      const copyFreshBtn = within(panel).getByRole('button', { name: STRINGS.officialApiFreshCopyBtn })
      copyFreshBtn.focus()

      // Hide window -> 20s passes with NO background polls
      visibility = 'hidden'
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000)
      })
      expect(calls.filter((c) => c.url === '/api/official')).toHaveLength(2)

      // Become visible again -> immediate silent refresh updates counts while keeping freshKey and focus
      const usedAt2 = Date.UTC(2026, 11, 20, 11, 30)
      official.bumpCalls('key-1', 7, usedAt2)
      visibility = 'visible'
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(calls.filter((c) => c.url === '/api/official')).toHaveLength(3)
      expect(within(panel).getByText('累计 140 次')).toBeInTheDocument()
      expect(within(panel).getByText(freshSecret)).toBeInTheDocument()
      expect(document.activeElement).toBe(copyFreshBtn)

      // Manual Refresh button updates counts and keeps focus on the Refresh button
      const refreshBtn = within(panel).getByRole('button', { name: STRINGS.officialApiRefreshBtn })
      refreshBtn.focus()
      const usedAt3 = Date.UTC(2026, 11, 20, 11, 45)
      official.bumpCalls('key-1', 4, usedAt3)
      await act(async () => {
        fireEvent.click(refreshBtn)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(calls.filter((c) => c.url === '/api/official')).toHaveLength(4)
      expect(within(panel).getByText('累计 144 次')).toBeInTheDocument()
      expect(document.activeElement).toBe(refreshBtn)

      // Silent refresh failure preserves old counts without switching to error/offline screen
      official.applyConfig({ error: 'network_error' })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(within(panel).getByText('累计 144 次')).toBeInTheDocument()
      expect(within(panel).queryByText(STRINGS.officialApiOfflineTitle)).toBeNull()

      // Manual refresh failure keeps old counts visible and displays non-destructive alert
      await act(async () => {
        fireEvent.click(refreshBtn)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(within(panel).getByText('累计 144 次')).toBeInTheDocument()
      expect(within(panel).getByRole('alert')).toHaveTextContent('无法连接官方账号服务')
      expect(within(panel).queryByText(STRINGS.officialApiOfflineTitle)).toBeNull()
      expect(document.activeElement).toBe(refreshBtn)
    } finally {
      if (origVisibility) {
        Object.defineProperty(document, 'visibilityState', origVisibility)
      } else {
        delete (document as unknown as { visibilityState?: DocumentVisibilityState }).visibilityState
      }
      vi.useRealTimers()
    }
  })
})
