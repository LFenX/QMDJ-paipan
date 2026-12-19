import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALL_PRESET_KEYS,
  Avatar,
  AvatarPicker,
  avatarSets,
  avatarSrc,
  defaultAvatarKey,
  shrinkAvatar,
} from './Avatar'
import { TopBar } from './TopBar'
import { STRINGS } from '../strings'

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2c8AAAAASUVORK5CYII='

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Avatar helpers and rendering', () => {
  it('bundles all four lgmon sets totaling 100 presets and maps emails deterministically', () => {
    expect(avatarSets.map((s) => [s.id, s.label, s.keys.length])).toEqual([
      ['critters', '小动物', 40],
      ['lorelei', '插画', 40],
      ['anime', '动漫', 15],
      ['moving', '会动的', 5],
    ])
    expect(ALL_PRESET_KEYS).toHaveLength(100)

    const d1 = defaultAvatarKey('demo@example.com')
    const d2 = defaultAvatarKey('DEMO@example.com ')
    expect(d1).toMatch(/^fiora-\d+$/)
    expect(d1).toBe(d2)

    // Empty, missing, and unrecognized avatar keys all resolve to the exact same default avatar
    const emptySrc = avatarSrc('', 'demo@example.com')
    const missingSrc = avatarSrc(undefined, 'demo@example.com')
    const unknownSrc = avatarSrc('not-a-real-avatar-999', 'demo@example.com')
    const invalidDataSrc = avatarSrc('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'demo@example.com')
    expect(emptySrc).toBeTruthy()
    expect(missingSrc).toBe(emptySrc)
    expect(unknownSrc).toBe(emptySrc)
    expect(invalidDataSrc).toBe(emptySrc)
  })

  it('falls back to the default avatar without broken image if a custom data URL fails to decode', () => {
    const fallback = avatarSrc('', 'demo@example.com')
    const brokenCustom = 'data:image/png;base64,AAAA'
    const { container } = render(<Avatar value={brokenCustom} seed="demo@example.com" size={48} />)
    const img = container.querySelector('img.qm-avatar') as HTMLImageElement
    expect(img).not.toBeNull()
    expect(img.getAttribute('src')).toBe(brokenCustom)

    fireEvent.error(img)
    expect(img.getAttribute('src')).toBe(fallback)
  })

  it('renders a static frame instead of animated WebP for moving avatars when prefers-reduced-motion is active', async () => {
    const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMediaMock)

    const { container } = render(<Avatar value="huaji-1" seed="demo@example.com" size={56} />)
    // Never renders the raw animated huaji-1.webp src while reduced motion is enabled
    const img = container.querySelector('img.qm-avatar')
    if (img) {
      expect(img.getAttribute('src')).not.toContain('huaji-1')
      expect(img).toHaveAttribute('data-static-frame', 'true')
    } else {
      const placeholder = container.querySelector('.qm-avatar.is-still-placeholder')
      expect(placeholder).not.toBeNull()
      expect(placeholder).toHaveAttribute('data-static-frame', 'pending')
    }
  })

  it('shows the avatar with email tooltip in TopBar when signed in without rendering email text', () => {
    const { container } = render(
      <TopBar
        page="paipan"
        onNavigate={vi.fn()}
        theme="light"
        onToggleTheme={vi.fn()}
        account={{
          signed_in: true,
          email: 'demo@example.com',
          avatar: 'lorelei-3',
          has_password: true,
          remember: true,
          offline: false,
          last_email: 'demo@example.com',
        }}
      />,
    )
    const avatarBtn = screen.getByRole('button', { name: STRINGS.accountPillAria('demo@example.com') })
    const avatarImg = avatarBtn.querySelector('img.qm-avatar')
    expect(avatarImg).not.toBeNull()
    expect(avatarImg?.getAttribute('src')).toBe(avatarSrc('lorelei-3', 'demo@example.com'))
    expect(avatarBtn).toHaveAttribute('title', 'demo@example.com')
    expect(container.textContent).not.toContain('demo@example.com')
  })

  it('rejects unsupported file types in shrinkAvatar', async () => {
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    await expect(shrinkAvatar(badFile)).rejects.toThrow(STRINGS.avatarErrFileType)
  })

  it('decodes uploaded images via data: URLs in shrinkAvatar without calling URL.createObjectURL', async () => {
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL')
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL')
    const loadedSrcs: string[] = []
    const OrigImage = window.Image

    class MockImage {
      naturalWidth = 320
      naturalHeight = 240
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(value: string) {
        loadedSrcs.push(value)
        queueMicrotask(() => this.onload?.())
      }
    }

    const drawImage = vi.fn()
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D)
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=')

    window.Image = MockImage as unknown as typeof Image
    try {
      const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'a.png', { type: 'image/png' })
      const largeGifBytes = new Uint8Array(46 * 1024)
      largeGifBytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
      const largeGifFile = new File([largeGifBytes], 'big.gif', { type: 'image/gif' })

      const outPng = await shrinkAvatar(pngFile)
      const outGif = await shrinkAvatar(largeGifFile)

      expect(outPng.startsWith('data:image/webp;base64,')).toBe(true)
      expect(outGif.startsWith('data:image/webp;base64,')).toBe(true)
      expect(loadedSrcs).toHaveLength(2)
      expect(loadedSrcs[0].startsWith('data:image/png;base64,')).toBe(true)
      expect(loadedSrcs[1].startsWith('data:image/gif;base64,')).toBe(true)
      expect(createObjectUrlSpy).not.toHaveBeenCalled()
      expect(revokeObjectUrlSpy).not.toHaveBeenCalled()
    } finally {
      window.Image = OrigImage
      getContextSpy.mockRestore()
      toDataUrlSpy.mockRestore()
      createObjectUrlSpy.mockRestore()
      revokeObjectUrlSpy.mockRestore()
    }
  })
})

describe('AvatarPicker interactions', () => {
  it('picks a built-in avatar and only saves when clicking 用这个', async () => {
    const user = userEvent.setup()
    const save = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn()

    render(<AvatarPicker value="" seed="demo@example.com" save={save} close={close} />)

    const saveBtn = screen.getByRole('button', { name: STRINGS.avatarBtnSave })
    expect(saveBtn).toBeDisabled()

    await user.click(screen.getByRole('tab', { name: /插画/ }))
    const option = screen.getByRole('option', { name: '插画 3' })
    await user.click(option)

    expect(option).toHaveAttribute('aria-selected', 'true')
    expect(save).not.toHaveBeenCalled()
    expect(saveBtn).toBeEnabled()

    await user.click(saveBtn)
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith('lorelei-3')
      expect(close).toHaveBeenCalledTimes(1)
    })
  })

  it('previews an uploaded image and saves the processed data URL on confirm', async () => {
    const user = userEvent.setup()
    const save = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn()
    const processUpload = vi.fn().mockResolvedValue(TINY_PNG_DATA_URL)

    render(
      <AvatarPicker
        value="lg-cat-1"
        seed="demo@example.com"
        save={save}
        close={close}
        processUpload={processUpload}
      />,
    )

    const input = screen.getByLabelText(STRINGS.avatarUploadInputAria)
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'face.png', { type: 'image/png' })
    await user.upload(input, file)

    await waitFor(() => {
      expect(processUpload).toHaveBeenCalledWith(file)
      expect(screen.getByText(STRINGS.avatarStateCustom)).toBeInTheDocument()
    })
    expect(save).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: STRINGS.avatarBtnSave }))
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(TINY_PNG_DATA_URL)
      expect(close).toHaveBeenCalledTimes(1)
    })
  })

  it('closes without saving on cancel or Escape', async () => {
    const user = userEvent.setup()
    const save = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn()

    render(<AvatarPicker value="lg-cat-1" seed="demo@example.com" save={save} close={close} />)

    await user.click(screen.getByRole('option', { name: '小动物 2' }))
    await user.click(screen.getByRole('button', { name: STRINGS.avatarBtnCancel }))

    expect(save).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)

    const closeOnEsc = vi.fn()
    render(<AvatarPicker value="lg-cat-1" seed="demo@example.com" save={save} close={closeOnEsc} />)
    await user.keyboard('{Escape}')
    expect(closeOnEsc).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
  })

  it('displays server errors inside the picker when saving fails and allows retry', async () => {
    const user = userEvent.setup()
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error('头像图片太大，请换一张小一点的图片'))
      .mockResolvedValueOnce(undefined)
    const close = vi.fn()

    render(<AvatarPicker value="lg-cat-1" seed="demo@example.com" save={save} close={close} />)

    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('option', { name: '小动物 5' }))
    await user.click(within(dialog).getByRole('button', { name: STRINGS.avatarBtnSave }))

    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent('头像图片太大，请换一张小一点的图片')
    })
    expect(close).not.toHaveBeenCalled()

    // Retry succeeds
    await user.click(within(dialog).getByRole('button', { name: STRINGS.avatarBtnSave }))
    await waitFor(() => {
      expect(close).toHaveBeenCalledTimes(1)
    })
  })
})
