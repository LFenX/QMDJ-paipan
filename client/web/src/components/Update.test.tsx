import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from '../api/client'
import type { AppPlatform, Update } from '../api/types'
import { App } from '../App'
import { TokenErrorView } from '../pages/TokenErrorView'
import { STRINGS as S } from '../strings'
import { DailyDurationChart } from './DailyDurationChart'
import { UpdateBar, UpdateCard, UpdateSettings, formatCheckedAt, useUpdates } from './Update'

const base: Update = {
  state: 'available',
  during: '',
  message: '',
  current: '0.2.0',
  version: '0.3.0',
  size: 9_000_000,
  done: 0,
  checked_at: Date.UTC(2026, 11, 19, 17, 30, 0), // 2026-12-20 01:30 Beijing time
}

describe('版本与更新（ui-010）', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('检查失败仅在设置页显示，开发版本不显示自动检查说明和按钮，设置页显示每 20 分钟自动检查与上次检查时间', () => {
    const action = vi.fn()
    const updates = {
      status: {
        ...base,
        state: 'error',
        during: 'check',
        version: '',
        message: '暂时无法连接。',
      } as Update,
      act: action,
    }
    const view = render(
      <>
        <UpdateBar updates={updates} />
        <UpdateCard updates={updates} narrow />
        <UpdateSettings updates={updates} />
      </>,
    )

    expect(screen.queryByRole('region', { name: S.updatesRegionAria })).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.getByText('暂时无法连接。')).toBeInTheDocument()
    expect(screen.getByText(/每 20 分钟自动检查/)).toBeInTheDocument()
    expect(screen.getByText(/上次检查：2026-12-20 01:30/)).toBeInTheDocument()
    expect(formatCheckedAt(base.checked_at!)).toBe('2026-12-20 01:30')

    fireEvent.click(screen.getByRole('button', { name: S.updatesCheck }))
    fireEvent.click(screen.getByRole('button', { name: S.updatesNotes }))
    expect(action.mock.calls).toEqual([['check'], ['notes']])

    // checked_at === 0 shows "尚未检查"
    view.rerender(
      <UpdateSettings
        updates={{ status: { ...base, state: 'idle', version: '', checked_at: 0 }, act: action }}
      />,
    )
    expect(screen.getByText(/每 20 分钟自动检查 · 尚未检查/)).toBeInTheDocument()

    // dev builds hide auto-check schedule and buttons
    view.rerender(
      <UpdateSettings
        updates={{ status: { ...base, current: 'dev', state: 'dev', checked_at: 0 }, act: action }}
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText(/每 20 分钟自动检查/)).toBeNull()
  })

  it('覆盖发现新版本、下载（已知/未知大小）、校验中、下载完成、启动中、失败重试全部状态，且 role=status 仅在阶段变化时更新', () => {
    const action = vi.fn()
    const bar = (patch: Partial<Update>) => (
      <UpdateBar updates={{ status: { ...base, ...patch }, act: action }} />
    )

    // 1. available with known size
    const view = render(bar({}))
    expect(screen.getByText('发现新版本 0.3.0', { selector: 'b' })).toBeInTheDocument()
    expect(screen.getByText('约 9.0 MB')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('发现新版本 0.3.0')
    fireEvent.click(screen.getByRole('button', { name: S.updatesNotes }))
    fireEvent.click(screen.getByRole('button', { name: S.updatesDownload }))
    expect(action.mock.calls).toEqual([['notes'], ['download']])

    // available with unknown size (size = 0) omits MB text
    view.rerender(bar({ size: 0 }))
    expect(screen.queryByText(/MB/)).toBeNull()
    expect(screen.getByRole('button', { name: S.updatesNotes })).toBeInTheDocument()

    // 2a. downloading with unknown size -> indeterminate progressbar, no aria-valuenow
    view.rerender(bar({ state: 'downloading', size: 0, done: 1_500_000 }))
    expect(screen.getByText('正在下载 0.3.0 · 1.5 MB')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
    expect(screen.getByRole('status')).toHaveTextContent('正在下载 0.3.0')

    // 2b. downloading with known size -> progress ticks do NOT change role="status"
    view.rerender(bar({ state: 'downloading', size: 9_000_000, done: 4_500_000 }))
    expect(screen.getByText('正在下载 0.3.0 · 4.5 / 9.0 MB')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByRole('status').textContent).toBe('正在下载 0.3.0')

    view.rerender(bar({ state: 'downloading', size: 9_000_000, done: 7_200_000 }))
    expect(screen.getByText('正在下载 0.3.0 · 7.2 / 9.0 MB')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '80')
    expect(screen.getByRole('status').textContent).toBe('正在下载 0.3.0')

    fireEvent.click(screen.getByRole('button', { name: S.updatesCancel }))

    // 3. verifying (done >= size > 0)
    view.rerender(bar({ state: 'downloading', size: 9_000_000, done: 9_000_000 }))
    expect(screen.getByText(S.updatesVerifying, { selector: 'b' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(S.updatesVerifying)
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')

    // 4. ready
    view.rerender(bar({ state: 'ready', size: 9_000_000, done: 9_000_000 }))
    expect(screen.getByText('0.3.0 已下载完成')).toBeInTheDocument()
    expect(screen.getByText(S.updatesReadyDesc)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('0.3.0 已下载完成')
    fireEvent.click(screen.getByRole('button', { name: S.updatesApply }))

    // 5. applying
    view.rerender(bar({ state: 'applying' }))
    expect(screen.getByText(S.updatesApplying, { selector: 'b' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(S.updatesApplying)
    expect(screen.queryByRole('button')).toBeNull()

    // 6. error (download & apply)
    view.rerender(bar({ state: 'error', during: 'download', message: '网络中断，请重试' }))
    expect(screen.getByText(S.updatesDownloadFailed)).toBeInTheDocument()
    expect(screen.getByText('网络中断，请重试')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('更新下载失败：网络中断，请重试')
    fireEvent.click(screen.getByRole('button', { name: S.updatesRetry }))

    view.rerender(bar({ state: 'error', during: 'apply', message: '无法启动安装程序' }))
    expect(screen.getByText(S.updatesApplyFailed)).toBeInTheDocument()
    expect(screen.getByText('无法启动安装程序')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: S.updatesRetry }))

    expect(action.mock.calls).toEqual([
      ['notes'],
      ['download'],
      ['cancel'],
      ['apply'],
      ['download'],
      ['download'],
    ])

    // Non-actionable states render nothing in TopBar
    for (const quietState of ['dev', 'idle', 'checking', 'none'] as const) {
      view.rerender(bar({ state: quietState }))
      expect(screen.queryByRole('region', { name: S.updatesRegionAria })).toBeNull()
    }
  })

  it('闲时 5 秒、忙时半秒轮询，窗口重获焦点时立即读取，应用更新后断开仍保持启动中', async () => {
    vi.useFakeTimers()
    const respond = (state: Update['state'], patch: Partial<Update> = {}) =>
      Response.json({ ...base, state, ...patch })
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(respond('none', { version: '' }))
      .mockResolvedValueOnce(respond('none', { version: '' }))
      .mockResolvedValueOnce(respond('available'))
      .mockResolvedValueOnce(respond('downloading', { done: 4_500_000 }))
      .mockResolvedValueOnce(respond('ready', { done: 9_000_000 }))
      .mockResolvedValueOnce(respond('applying'))
      .mockRejectedValue(new Error('closed'))

    const api = new ApiClient({ token: '', fetcher })
    const { result, unmount } = renderHook(() => useUpdates(api, true))
    const tick = (n: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(n)
      })

    // Initial mount GET
    await tick(0)
    expect(fetcher).toHaveBeenCalledTimes(1)

    // Idle polling interval is 5000ms
    await tick(4999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(fetcher).toHaveBeenCalledTimes(2)

    // Window focus immediately triggers a read without waiting 5s
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(result.current.status?.state).toBe('available')

    // Start download -> deduplicates double click and switches to 500ms busy polling
    await act(async () => {
      result.current.act('download')
      result.current.act('download')
    })
    expect(fetcher.mock.calls[3][0]).toBe('/api/update/download')
    expect(fetcher.mock.calls[3][1]).toMatchObject({ method: 'POST', body: '{}' })

    await tick(499)
    expect(result.current.status?.state).toBe('downloading')
    await tick(1)
    expect(result.current.status?.state).toBe('ready')

    // Apply update -> local server closing still keeps state as applying
    await act(async () => {
      result.current.act('apply')
    })
    await tick(500)
    expect(fetcher).toHaveBeenCalledTimes(7)
    expect(result.current.status?.state).toBe('applying')

    unmount()
    await tick(5000)
    expect(fetcher).toHaveBeenCalledTimes(7)
  })
})

describe('安卓平台更新与通用文案（ui-015）', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('安卓上使用系统安装界面文案且不出现 Windows 专有说法，缺省 platform 时保持 Windows 文案不变', () => {
    const action = vi.fn()
    const renderAll = (patch: Partial<Update>, platform?: AppPlatform) => (
      <>
        <UpdateBar updates={{ status: { ...base, ...patch }, act: action, platform }} />
        <UpdateSettings updates={{ status: { ...base, ...patch }, act: action, platform }} platform={platform} />
      </>
    )

    // 1. Android: none -> "暂无安卓更新"
    const view = render(renderAll({ state: 'none', version: '' }, 'android'))
    expect(screen.getByText('暂无安卓更新', { selector: 'b' })).toBeInTheDocument()
    expect(screen.queryByText(S.updatesNone)).toBeNull()

    // 2. Android: ready -> button "安装更新", desc "系统会请你确认安装", no restart wording
    view.rerender(renderAll({ state: 'ready', size: 9_000_000, done: 9_000_000 }, 'android'))
    expect(screen.getAllByRole('button', { name: '安装更新' })).toHaveLength(2)
    expect(screen.getAllByText('系统会请你确认安装')).toHaveLength(2)
    expect(screen.queryByText(/重启并更新|重启后自动更新|关闭并安装/)).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: '安装更新' })[0])
    expect(action).toHaveBeenCalledWith('apply')

    // 3. Android: applying -> "正在打开系统安装界面…" + conditional permission hint
    view.rerender(renderAll({ state: 'applying' }, 'android'))
    expect(screen.getAllByText('正在打开系统安装界面…', { selector: 'b' })).toHaveLength(2)
    expect(screen.getAllByText('如果系统提示不允许安装，请先开启权限，再返回重试')).toHaveLength(2)
    expect(screen.queryByText(/即将关闭并安装|重启/)).toBeNull()

    // 4. Android: apply error with empty message falls back to unknown-apps permission hint
    view.rerender(renderAll({ state: 'error', during: 'apply', message: '' }, 'android'))
    expect(screen.getAllByText('无法打开安装界面')).toHaveLength(2)
    expect(screen.getAllByText('请在系统设置中允许奇门遁甲安装应用，再返回重试')).toHaveLength(2)

    // 5. Missing platform defaults to Windows and keeps Windows wording unchanged
    view.rerender(renderAll({ state: 'ready', size: 9_000_000, done: 9_000_000 }, undefined))
    expect(screen.getAllByRole('button', { name: '重启并更新' })).toHaveLength(2)
    expect(screen.getAllByText('重启后自动更新，登录和设置都会保留')).toHaveLength(2)

    view.rerender(renderAll({ state: 'none', version: '' }, undefined))
    expect(screen.getByText('已是最新版本', { selector: 'b' })).toBeInTheDocument()
  })

  it('安卓上进入系统安装界面后若取消并返回，状态回到可再次安装的 ready 状态', async () => {
    vi.useFakeTimers()
    const respond = (state: Update['state']) =>
      Response.json({ ...base, state, size: 9_000_000, done: 9_000_000 })
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(respond('ready'))
      .mockResolvedValueOnce(respond('applying'))
      .mockResolvedValueOnce(respond('ready'))

    const api = new ApiClient({ token: '', fetcher })
    const { result, unmount } = renderHook(() => useUpdates(api, true, 'android'))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.status?.state).toBe('ready')
    expect(result.current.platform).toBe('android')

    // Tap "安装更新" -> enters applying
    await act(async () => {
      result.current.act('apply')
    })
    expect(result.current.status?.state).toBe('applying')

    // User cancels in Android system installer and returns to app -> focus reads ready again
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(result.current.status?.state).toBe('ready')
    unmount()
  })

  it('根据 GET /api/app 的 platform 切换激活页隐私说明、柱形图提示与令牌错误提示，Windows 保持不变', async () => {
    function createPlatformApp(platform?: AppPlatform) {
      const fetcher = vi.fn<typeof fetch>(async (input) => {
        const url = String(input)
        if (url === '/api/app') {
          return Response.json(
            platform
              ? { version: '0.3.0', account_service_configured: true, platform }
              : { version: '0.3.0', account_service_configured: true },
          )
        }
        if (url === '/api/account') {
          return Response.json({
            signed_in: true,
            email: 'demo@example.com',
            avatar: '',
            has_password: true,
            remember: true,
            offline: false,
            last_email: 'demo@example.com',
          })
        }
        if (url === '/api/license') {
          return Response.json({
            state: 'missing',
            owner: false,
            label: '',
            expires_at: 0,
            tail: '',
            problem: '',
            usage: { today_seconds: 0, total_seconds: 0 },
          })
        }
        if (url === '/api/update') {
          return Response.json({ ...base, state: 'ready', size: 9_000_000, done: 9_000_000 })
        }
        return Response.json({ error: { code: 'not_found', message: '未找到' } }, { status: 404 })
      })
      return new ApiClient({ token: 'tok', fetcher })
    }

    // Android app: ActivationPage shows "不采集设备用户名" and TopBar UpdateBar shows "安装更新"
    const androidView = render(<App token="tok" client={createPlatformApp('android')} />)
    expect(await screen.findByText(/不采集设备用户名/)).toBeInTheDocument()
    expect(screen.queryByText(/计算机用户名/)).toBeNull()
    const topBarAndroid = screen.getByRole('banner', { name: S.topBarAria })
    expect(await within(topBarAndroid).findByRole('button', { name: '安装更新' })).toBeInTheDocument()
    expect(within(topBarAndroid).getByText('系统会请你确认安装')).toBeInTheDocument()
    androidView.unmount()

    // Missing platform -> defaults to Windows ("不采集计算机用户名" + "重启并更新")
    const winView = render(<App token="tok" client={createPlatformApp(undefined)} />)
    expect(await screen.findByText(/不采集计算机用户名/)).toBeInTheDocument()
    const topBarWin = screen.getByRole('banner', { name: S.topBarAria })
    expect(await within(topBarWin).findByRole('button', { name: '重启并更新' })).toBeInTheDocument()
    winView.unmount()

    // Chart aria-label & TokenErrorView omit keyboard/desktop wording on Android while keeping Windows unchanged
    const sampleDays = [{ day: '2026-12-20', users: 2, seconds: 3600, charts: 5, api_calls: 1 }]
    const extras = render(
      <>
        <DailyDurationChart days={sampleDays} platform="android" />
        <TokenErrorView platform="android" />
      </>,
    )
    expect(screen.getByRole('region', { name: S.adminUsageChartAriaAndroid })).toBeInTheDocument()
    expect(screen.getByText(S.tokenErrorHintAndroid)).toBeInTheDocument()
    expect(screen.queryByText(/方向键|桌面|计算机/)).toBeNull()

    extras.rerender(
      <>
        <DailyDurationChart days={sampleDays} platform="windows" />
        <TokenErrorView platform="windows" />
      </>,
    )
    expect(screen.getByRole('region', { name: S.adminUsageChartAria })).toBeInTheDocument()
    expect(screen.getByText(S.tokenErrorHint)).toBeInTheDocument()
  })
})
