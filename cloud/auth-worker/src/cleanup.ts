export function cleanup(db: D1Database, now: number) {
  // 限制单次清理的行数，避免积压的过期数据拖慢发码和登录。
  return [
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
