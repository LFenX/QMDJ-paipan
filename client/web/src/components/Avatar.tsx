/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useId, useRef, useState } from 'react'
import type { AppPlatform } from '../api/types'
import { critterKeys, critterSrc } from '../critters'
import { STRINGS } from '../strings'
import { Glyph } from './Glyph'

/*
 * Four bundled avatar sets ported from lgmon (see src/avatars/LICENSE):
 * lgmon's own little animals, Lorelei portraits, fiora anime stills, and animated huaji stickers.
 * Only a preset key or a <= 64 KB data URL is stored locally per account.
 */
const files = import.meta.glob('../avatars/*.{webp,jpg,gif,svg}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>

const presets: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.replace(/^.*\/|\.\w+$/g, ''), url]),
)

const numbered = (prefix: string) =>
  Object.keys(presets)
    .filter((key) => key.startsWith(prefix))
    .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))

const stills = numbered('fiora-')
const movingKeys = numbered('huaji-')

/* The sets as the picker shows them; every key matches client/internal/account/avatar.go. */
export const avatarSets: { id: string; label: string; keys: string[] }[] = [
  { id: 'critters', label: STRINGS.avatarSetCritters, keys: critterKeys },
  { id: 'lorelei', label: STRINGS.avatarSetLorelei, keys: numbered('lorelei-') },
  { id: 'anime', label: STRINGS.avatarSetAnime, keys: stills },
  { id: 'moving', label: STRINGS.avatarSetMoving, keys: movingKeys },
]

export const ALL_PRESET_KEYS: readonly string[] = avatarSets.flatMap((set) => set.keys)

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|gif|webp);base64,/i
const STATIC_FRAME_CACHE = new Map<string, string>()

/* FNV-1a 32-bit hash matching lgmon so an email maps to the same built-in avatar everywhere. */
export function hashAvatarSeed(value: string): number {
  let result = 2166136261
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index)
    result = Math.imul(result, 16777619)
  }
  return result >>> 0
}

export function defaultAvatarKey(seed = ''): string {
  const normalized = seed.trim().toLowerCase()
  return stills[hashAvatarSeed(normalized || 'qmdj') % stills.length] || ''
}

export function isAnimatedAvatar(value: string | undefined): boolean {
  if (!value) return false
  return value.startsWith('huaji-') || /^data:image\/gif;base64,/i.test(value)
}

export function randomAvatar(current = ''): string {
  const choices = ALL_PRESET_KEYS.filter((key) => key !== current)
  return choices[Math.floor(Math.random() * choices.length)] || current
}

export function avatarSrc(value: string | undefined, seed = ''): string {
  if (value && DATA_IMAGE_RE.test(value)) return value
  if (value && Object.hasOwn(presets, value)) return presets[value]
  const critter = value ? critterSrc(value) : ''
  if (critter) return critter
  return presets[defaultAvatarKey(seed)] || ''
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readReducedMotion)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(mq.matches)
    onChange()
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    return undefined
  }, [])

  return reduced
}

/* Capture the first frame of an animated WebP/GIF onto an offscreen canvas for reduced-motion mode. */
function captureStaticFrame(src: string): Promise<string> {
  const cached = STATIC_FRAME_CACHE.get(src)
  if (cached) return Promise.resolve(cached)

  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const w = Math.min(160, img.naturalWidth || 128)
        const h = Math.min(160, img.naturalHeight || 128)
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve('')
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/png')
        if (dataUrl.startsWith('data:image/')) {
          STATIC_FRAME_CACHE.set(src, dataUrl)
          resolve(dataUrl)
          return
        }
      } catch {
        // Canvas unavailable (e.g. non-canvas test environment).
      }
      resolve('')
    }
    img.onerror = () => resolve('')
    img.src = src
  })
}

export function Avatar({
  value,
  seed,
  size = 24,
  label,
}: {
  value?: string
  seed?: string
  size?: number
  label?: string
}) {
  const reducedMotion = useReducedMotion()
  const primarySrc = avatarSrc(value, seed)
  const fallbackSrc = presets[defaultAvatarKey(seed)] || ''
  const animated = isAnimatedAvatar(value)
  const needsStillFrame = reducedMotion && animated && Boolean(primarySrc)

  const [stillFrame, setStillFrame] = useState<{ forSrc: string; url: string } | null>(() => {
    if (!needsStillFrame) return null
    const cached = STATIC_FRAME_CACHE.get(primarySrc)
    return cached ? { forSrc: primarySrc, url: cached } : null
  })
  const [brokenSet, setBrokenSet] = useState<string[]>([])

  useEffect(() => {
    if (!needsStillFrame) return
    const cached = STATIC_FRAME_CACHE.get(primarySrc)
    if (cached) {
      setStillFrame({ forSrc: primarySrc, url: cached })
      return
    }
    let active = true
    void captureStaticFrame(primarySrc).then((url) => {
      if (active && url) {
        setStillFrame({ forSrc: primarySrc, url })
      }
    })
    return () => {
      active = false
    }
  }, [needsStillFrame, primarySrc])

  // Under prefers-reduced-motion, hold a quiet placeholder until frame 0 is frozen so animation never flashes.
  if (needsStillFrame) {
    const frozenUrl = stillFrame?.forSrc === primarySrc ? stillFrame.url : STATIC_FRAME_CACHE.get(primarySrc)
    if (!frozenUrl) {
      return (
        <span
          className="qm-avatar is-still-placeholder"
          data-static-frame="pending"
          style={{ width: size, height: size }}
          role={label ? 'img' : undefined}
          aria-label={label ? STRINGS.avatarAltWithLabel(label) : undefined}
          aria-hidden={label ? undefined : true}
        />
      )
    }
    return (
      <img
        className="qm-avatar"
        data-static-frame="true"
        src={frozenUrl}
        width={size}
        height={size}
        alt={label ? STRINGS.avatarAltWithLabel(label) : ''}
        aria-hidden={label ? undefined : true}
        draggable={false}
      />
    )
  }

  const effectiveSrc = !brokenSet.includes(primarySrc)
    ? primarySrc
    : fallbackSrc && !brokenSet.includes(fallbackSrc)
      ? fallbackSrc
      : ''

  if (!effectiveSrc) {
    return (
      <span
        className="qm-avatar fallback"
        style={{ width: size, height: size, fontSize: size * 0.46 }}
        aria-hidden="true"
      >
        {(label || seed || '?').trim().slice(0, 1).toUpperCase()}
      </span>
    )
  }

  return (
    <img
      className="qm-avatar"
      src={effectiveSrc}
      width={size}
      height={size}
      alt={label ? STRINGS.avatarAltWithLabel(label) : ''}
      aria-hidden={label ? undefined : true}
      draggable={false}
      loading="lazy"
      decoding="async"
      onError={() => {
        setBrokenSet((prev) => (prev.includes(effectiveSrc) ? prev : [...prev, effectiveSrc]))
      }}
    />
  )
}

const MAX_UPLOAD_DATA_URL_LEN = 60 * 1024

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(STRINGS.avatarErrFileRead))
    reader.readAsDataURL(file)
  })
}

/*
 * Shrinks an uploaded image to a 160 px square cropped from center, keeping the resulting
 * base64 data URL under 64 KB to satisfy client/internal/account/avatar.go.
 * Small GIFs (<= 44 KB raw) are preserved as-is so animation stays intact.
 */
export async function shrinkAvatar(file: File, platform: AppPlatform = 'windows'): Promise<string> {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
    throw new Error(STRINGS.avatarErrFileType)
  }
  // Load via data: URL rather than blob: so img-src 'self' data: CSP never blocks decoding.
  const dataUrl = await readAsDataUrl(file)
  if (file.type === 'image/gif' && file.size <= 44 * 1024) {
    return dataUrl
  }
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error(STRINGS.avatarErrFileDecode))
    element.src = dataUrl
  })
  const side = Math.min(image.naturalWidth, image.naturalHeight)
  if (!side) throw new Error(STRINGS.avatarErrFileDecode)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 160
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error(platform === 'android' ? STRINGS.avatarErrNoCanvasAndroid : STRINGS.avatarErrNoCanvas)
  }
  context.drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    160,
    160,
  )
  for (const quality of [0.86, 0.7, 0.5]) {
    let result = canvas.toDataURL('image/webp', quality)
    if (!result.startsWith('data:image/webp')) result = canvas.toDataURL('image/jpeg', quality)
    if (result.length <= MAX_UPLOAD_DATA_URL_LEN) return result
  }
  throw new Error(STRINGS.avatarErrTooLarge)
}

export interface AvatarPickerProps {
  value?: string
  seed?: string
  title?: string
  platform?: AppPlatform
  save: (avatar: string) => Promise<unknown>
  close: () => void
  processUpload?: (file: File) => Promise<string>
}

/*
 * Modal picker adapted from lgmon's AvatarPicker: live preview on top, four bundled sets
 * plus custom image upload below. Nothing is persisted until the user clicks "用这个".
 */
export function AvatarPicker({
  value = '',
  seed = '',
  title = STRINGS.avatarDialogTitle,
  platform = 'windows',
  save,
  close,
  processUpload,
}: AvatarPickerProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [chosen, setChosen] = useState(value)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [setId, setSetId] = useState(
    () => avatarSets.find((item) => item.keys.includes(value))?.id || avatarSets[0].id,
  )

  const custom = chosen.startsWith('data:image/')
  const shown = avatarSets.find((item) => item.id === setId) || avatarSets[0]

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [busy, close])

  const handleSave = () => {
    if (busy || !chosen || chosen === value) return
    setBusy(true)
    setError('')
    save(chosen)
      .then(() => {
        close()
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : STRINGS.avatarErrSaveFailed)
      })
      .finally(() => {
        setBusy(false)
      })
  }

  return (
    <div
      className="qm-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) close()
      }}
    >
      <div
        ref={dialogRef}
        className="qm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="qm-btn ghost small icon"
            disabled={busy}
            aria-label={STRINGS.avatarDialogClose}
            onClick={close}
          >
            <Glyph name="close" size={16} />
          </button>
        </header>

        <div className="qm-dialog-body">
          <div className="qm-avatar-picker">
            <div className="qm-avatar-picker-now">
              <Avatar value={chosen} seed={seed} size={72} label={STRINGS.avatarPreviewLabel} />
              <div className="qm-avatar-picker-now-t">
                <b>
                  {custom
                    ? STRINGS.avatarStateCustom
                    : chosen === value
                      ? STRINGS.avatarStateCurrent
                      : STRINGS.avatarStateChanged}
                </b>
                <span>{STRINGS.avatarPreviewHint}</span>
                <div className="qm-avatar-picker-now-acts">
                  <button
                    type="button"
                    className="qm-btn small"
                    disabled={busy}
                    onClick={() => {
                      const next = randomAvatar(chosen)
                      setChosen(next)
                      setError('')
                      setSetId(avatarSets.find((item) => item.keys.includes(next))?.id || setId)
                    }}
                  >
                    <Glyph name="refresh" size={14} />
                    {STRINGS.avatarBtnRandom}
                  </button>
                  <button
                    type="button"
                    className="qm-btn small ghost"
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Glyph name="upload" size={14} />
                    {STRINGS.avatarBtnUpload}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    hidden
                    aria-label={STRINGS.avatarUploadInputAria}
                    onChange={(event) => {
                      const picked = event.target.files?.[0]
                      event.target.value = ''
                      if (!picked) return
                      setError('')
                      ;(processUpload ? processUpload(picked) : shrinkAvatar(picked, platform))
                        .then(setChosen)
                        .catch((err: unknown) =>
                          setError(err instanceof Error ? err.message : STRINGS.avatarErrUploadGeneric),
                        )
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="qm-avatar-picker-tabs" role="tablist" aria-label={STRINGS.avatarTabsAria}>
              {avatarSets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={item.id === shown.id}
                  onClick={() => setSetId(item.id)}
                >
                  {item.label}
                  <small>{item.keys.length}</small>
                </button>
              ))}
            </div>

            <div
              className="qm-avatar-picker-grid"
              role="listbox"
              aria-label={STRINGS.avatarSetGridAria(shown.label)}
            >
              {shown.keys.map((key, index) => (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={key === chosen}
                  aria-label={STRINGS.avatarItemAria(shown.label, index + 1)}
                  onClick={() => {
                    setChosen(key)
                    setError('')
                  }}
                >
                  <Avatar value={key} size={56} />
                  {key === chosen && (
                    <span className="qm-avatar-picker-check" aria-hidden="true">
                      <Glyph name="check" size={12} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>

        <footer>
          {error && (
            <p className="qm-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="qm-btn" disabled={busy} onClick={close}>
            {STRINGS.avatarBtnCancel}
          </button>
          <button
            type="button"
            className="qm-btn primary"
            disabled={busy || !chosen || chosen === value}
            onClick={handleSave}
          >
            {busy ? STRINGS.avatarBtnSaving : STRINGS.avatarBtnSave}
          </button>
        </footer>
      </div>
    </div>
  )
}
