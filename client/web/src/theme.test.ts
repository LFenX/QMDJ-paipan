import { describe, expect, it, vi } from 'vitest'
import { applyTheme, readStoredTheme, resolveInitialTheme } from './theme'

describe('theme cookie persistence', () => {
  it('reads exact qm theme cookie and ignores unrelated or invalid values', () => {
    expect(readStoredTheme('other-qmdj-theme=dark; foo=bar')).toBeNull()
    expect(readStoredTheme('qmdj-theme=sepia')).toBeNull()
    expect(readStoredTheme('foo=1; qmdj-theme=dark; bar=2')).toBe('dark')
    expect(readStoredTheme('qmdj-theme=light')).toBe('light')
  })

  it('persists theme with 1-year SameSite=Strict root cookie and never touches localStorage', () => {
    const cookieSetter = vi.spyOn(document, 'cookie', 'set')
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    applyTheme('dark', true)

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(cookieSetter).toHaveBeenCalledWith('qmdj-theme=dark; path=/; max-age=31536000; SameSite=Strict')
    expect(readStoredTheme()).toBe('dark')
    expect(resolveInitialTheme()).toBe('dark')
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(localStorage.length).toBe(0)
  })
})
