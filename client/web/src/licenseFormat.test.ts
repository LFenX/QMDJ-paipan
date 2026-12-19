import { describe, expect, it } from 'vitest'
import {
  formatBeijingDateTime,
  formatDuration,
  formatLicenseKey,
  formatRemainingDays,
  isCompleteLicenseKey,
} from './licenseFormat'

describe('license formatting helpers', () => {
  it('formats typed and pasted activation keys into uppercase QMDJ groups', () => {
    expect(formatLicenseKey('')).toBe('')
    expect(formatLicenseKey('qm')).toBe('QM')
    expect(formatLicenseKey('qmdj')).toBe('QMDJ')
    expect(formatLicenseKey('qmdj23456')).toBe('QMDJ-23456')
    expect(formatLicenseKey('  qmdj - 23456 789ab cdefg hjkmn ')).toBe('QMDJ-23456-789AB-CDEFG-HJKMN')
    expect(formatLicenseKey('23456789ABCDEFGHJKMN')).toBe('QMDJ-23456-789AB-CDEFG-HJKMN')
    expect(isCompleteLicenseKey('QMDJ-23456-789AB-CDEFG-HJKMN')).toBe(true)
    expect(isCompleteLicenseKey('QMDJ-23456')).toBe(false)
  })

  it('formats durations as Chinese hours and minutes rather than raw seconds', () => {
    expect(formatDuration(0)).toBe('0 分')
    expect(formatDuration(45)).toBe('不足 1 分')
    expect(formatDuration(1200)).toBe('20 分')
    expect(formatDuration(7200)).toBe('2 小时')
    expect(formatDuration(12000)).toBe('3 小时 20 分')
    expect(formatDuration(91200)).toBe('25 小时 20 分')
  })

  it('formats UTC milliseconds in Beijing Time (UTC+8) and computes remaining days', () => {
    // 2026-12-20 00:10 UTC == 2026-12-20 08:10 Beijing Time
    const utcMs = Date.UTC(2026, 11, 20, 0, 10, 0)
    expect(formatBeijingDateTime(utcMs)).toBe('2026-12-20 08:10')
    expect(formatBeijingDateTime(0)).toBe('—')

    expect(formatRemainingDays(0, utcMs)).toBe('不过期')
    expect(formatRemainingDays(utcMs - 1000, utcMs)).toBe('已到期')
    expect(formatRemainingDays(utcMs + 5 * 3_600_000, utcMs)).toBe('剩余不足 1 天（约 5 小时）')
    expect(formatRemainingDays(utcMs + 10 * 86_400_000, utcMs)).toBe('剩余 10 天')
  })
})
