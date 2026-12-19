import { DAY } from './license-token.ts'

export function beijingDay(now: number, daysAgo = 0) {
  return new Date(now + 8 * 3_600_000 - daysAgo * DAY).toISOString().slice(0, 10)
}

export function cleanup(db: D1Database, now: number) {
  // 限制单次清理的行数，避免积压的过期数据拖慢发码和登录。
  return [
    db.prepare(
      `DELETE FROM license_usage WHERE rowid IN (
         SELECT rowid FROM license_usage WHERE day < ? ORDER BY day LIMIT 100
       )`,
    ).bind(beijingDay(now, 399)),
    db.prepare(
      `DELETE FROM sessions WHERE rowid IN (
         SELECT rowid FROM sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 100
       )`,
    ).bind(now),
    db.prepare(
      `DELETE FROM rate_limits WHERE rowid IN (
         SELECT rowid FROM rate_limits WHERE window_end <= ? ORDER BY window_end LIMIT 100
       )`,
    ).bind(now),
  ]
}
