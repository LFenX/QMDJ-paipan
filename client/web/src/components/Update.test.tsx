import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from '../api/client'
import type { Update } from '../api/types'
import { UpdateCard, UpdateSettings, useUpdates } from './Update'

const base: Update = {
  state: 'available',
  during: '',
  message: '',
  current: '0.2.0',
  version: '0.3.0',
  size: 0,
  done: 0,
}

describe('版本与更新', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  it('检查失败仅在设置页显示，开发版本不显示检查按钮', () => {
    const action = vi.fn()
    const updates = {
      status: { ...base, state: 'error', during: 'check', version: '', message: '暂时无法连接。' } as Update,
      act: action,
    }
    const view = render(
      <>
        <UpdateCard updates={updates} narrow={false} />
        <UpdateSettings updates={updates} />
      </>,
    )
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.getByText('暂时无法连接。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }))
    fireEvent.click(screen.getByRole('button', { name: '更新说明' }))
    expect(action.mock.calls).toEqual([['check'], ['notes']])
    view.rerender(
      <UpdateSettings updates={{ status: { ...base, current: 'dev', state: 'dev' }, act: action }} />,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('下载、取消、校验、明确重启和失败重试', () => {
    const action = vi.fn()
    const card = (props: Partial<Update>) => (
      <UpdateCard updates={{ status: { ...base, ...props }, act: action }} narrow />
    )
    const view = render(card({}))
    fireEvent.click(screen.getByRole('button', { name: '下载更新' }))
    view.rerender(card({ state: 'downloading', done: 3 }))
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('value')
    expect(screen.queryByText(/%/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消下载' }))
    view.rerender(card({ state: 'downloading', done: 3, size: 8 }))
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '37')
    view.rerender(card({ state: 'downloading', done: 8, size: 8 }))
    expect(screen.getByText(/正在校验/)).toBeInTheDocument()
    view.rerender(card({ state: 'ready' }))
    expect(action.mock.calls).toEqual([['download'], ['cancel']])
    fireEvent.click(screen.getByRole('button', { name: '重启并更新' }))
    view.rerender(card({ state: 'error', during: 'apply', message: '请重试。' }))
    fireEvent.click(screen.getByRole('button', { name: '重新下载' }))
    expect(action.mock.calls).toEqual([['download'], ['cancel'], ['apply'], ['download']])
  })

  it('闲时一分钟、忙时半秒轮询，应用更新后断开仍保持正在更新', async () => {
    vi.useFakeTimers()
    const respond = (state: Update['state']) => Response.json({ ...base, state })
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(respond('available'))
      .mockResolvedValueOnce(respond('available'))
      .mockResolvedValueOnce(respond('downloading'))
      .mockResolvedValueOnce(respond('ready'))
      .mockResolvedValueOnce(respond('applying'))
      .mockRejectedValue(new Error('closed'))
    const api = new ApiClient({ token: '', fetcher })
    const { result, unmount } = renderHook(() => useUpdates(api, true))
    const tick = (n: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(n)
      })
    await tick(59999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await act(async () => {
      result.current.act('download')
      result.current.act('download')
    })
    expect(fetcher.mock.calls[2][0]).toBe('/api/update/download')
    expect(fetcher.mock.calls[2][1]).toMatchObject({ method: 'POST', body: '{}' })
    await tick(499)
    expect(result.current.status?.state).toBe('downloading')
    await tick(1)
    expect(result.current.status?.state).toBe('ready')
    await act(async () => {
      result.current.act('apply')
    })
    await tick(500)
    expect(fetcher).toHaveBeenCalledTimes(6)
    expect(result.current.status?.state).toBe('applying')
    unmount()
    await tick(1000)
    expect(fetcher).toHaveBeenCalledTimes(6)
  })
})
