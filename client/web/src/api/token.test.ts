import { describe, expect, it, vi } from 'vitest'
import { consumeLaunchToken, getSessionTokenKey } from './token'

describe('consumeLaunchToken', () => {
  it('reads #token from hash, clears URL immediately, saves only to sessionStorage, and never logs', () => {
    const replaceState = vi.fn()
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const fakeWindow = {
      location: { pathname: '/', search: '', hash: '#token=launch-abc-123' },
      history: { replaceState },
      sessionStorage,
    }

    const token = consumeLaunchToken(fakeWindow)

    expect(token).toBe('launch-abc-123')
    expect(replaceState).toHaveBeenCalledTimes(1)
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(sessionStorage.getItem(getSessionTokenKey())).toBe('launch-abc-123')
    expect(localStorage.length).toBe(0)
    expect(logSpy).not.toHaveBeenCalled()
    expect(infoSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('preserves unrelated hash segments while stripping token', () => {
    const replaceState = vi.fn()
    const fakeWindow = {
      location: { pathname: '/app', search: '?v=1', hash: '#view=login&token=tok%2B99&tab=code' },
      history: { replaceState },
      sessionStorage,
    }

    const token = consumeLaunchToken(fakeWindow)

    expect(token).toBe('tok+99')
    expect(replaceState).toHaveBeenCalledWith(null, '', '/app?v=1#view=login&tab=code')
  })

  it('falls back to sessionStorage after a refresh when hash is empty', () => {
    sessionStorage.setItem(getSessionTokenKey(), 'persisted-session-token')
    const replaceState = vi.fn()
    const fakeWindow = {
      location: { pathname: '/', search: '', hash: '' },
      history: { replaceState },
      sessionStorage,
    }

    const token = consumeLaunchToken(fakeWindow)

    expect(token).toBe('persisted-session-token')
    expect(replaceState).not.toHaveBeenCalled()
  })
})
