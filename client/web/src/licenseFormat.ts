/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/*
 * Shapes typed or pasted activation keys into QMDJ-XXXXX-XXXXX-XXXXX-XXXXX
 * without fighting backspace across the QMDJ prefix or group hyphens.
 */
export function formatLicenseKey(value: string): string {
  const plain = value.toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (!plain) return ''
  if ('QMDJ'.startsWith(plain)) return plain
  const body = (plain.startsWith('QMDJ') ? plain.slice(4) : plain).slice(0, 20)
  const groups = body.match(/.{1,5}/g) ?? []
  return 'QMDJ' + (groups.length ? '-' + groups.join('-') : '')
}

export function isCompleteLicenseKey(value: string): boolean {
  return /^QMDJ-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(value.trim())
}

/* Format duration seconds as human Chinese text (e.g. "3 小时 20 分"), never raw seconds. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 分'
  const whole = Math.floor(seconds)
  if (whole < 60) return '不足 1 分'
  const totalMinutes = Math.floor(whole / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes} 分`
  if (minutes === 0) return `${hours} 小时`
  return `${hours} 小时 ${minutes} 分`
}

/* Deterministic UTC+8 (Beijing Time) formatting regardless of host OS timezone. */
export function formatBeijingDateTime(utcMs: number): string {
  if (!Number.isFinite(utcMs) || utcMs <= 0) return '—'
  const d = new Date(utcMs + BEIJING_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

export function formatBeijingDate(utcMs: number): string {
  if (!Number.isFinite(utcMs) || utcMs <= 0) return '—'
  const d = new Date(utcMs + BEIJING_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

export function formatRemainingDays(expiresAtMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) return '不过期'
  const diff = expiresAtMs - nowMs
  if (diff <= 0) return '已到期'
  if (diff < DAY_MS) {
    const hours = Math.max(1, Math.ceil(diff / HOUR_MS))
    return `剩余不足 1 天（约 ${hours} 小时）`
  }
  const days = Math.ceil(diff / DAY_MS)
  return `剩余 ${days} 天`
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall back to execCommand for WebViews without Clipboard API permission.
    }
  }
  if (typeof document === 'undefined') return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.style.pointerEvents = 'none'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    document.body.removeChild(area)
  }
  return ok
}
