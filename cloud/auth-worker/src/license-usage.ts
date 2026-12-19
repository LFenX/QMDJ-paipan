import { beijingDay } from './cleanup.ts'
import { RequestError } from './types.ts'

export interface Usage {
  day: string
  seconds: number
  charts: number
  api_calls: number
}

function validCount(value: unknown, max: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
}

export function readUsage(value: unknown, now: number): Usage[] {
  if (value === undefined) return []
  const invalid = () => new RequestError(400, 'bad_request', '请按北京日期提交最近 31 天的累计使用数据')
  if (!Array.isArray(value) || value.length > 31) throw invalid()
  const from = beijingDay(now, 30)
  const to = beijingDay(now)
  return value.map(row => {
    if (!row || typeof row !== 'object') throw invalid()
    const { day, seconds, charts, api_calls } = row
    if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day) || day < from || day > to ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day ||
        !validCount(seconds, 86400) || !validCount(charts, 2_147_483_647) || !validCount(api_calls, 2_147_483_647)) {
      throw invalid()
    }
    return { day, seconds, charts, api_calls }
  })
}

export function saveUsage(db: D1Database, uid: string, dev: string, rows: Usage[], owner: boolean) {
  // 以账号、设备和日期为粒度；补传旧快照不能回退任一计数。
  return rows.map(r => db.prepare(
    `INSERT INTO license_usage (user_id, device_id, day, seconds, charts, api_calls)
     SELECT user_id, device_id, ?, ?, ?, ? FROM license_devices
     WHERE user_id = ? AND device_id = ? AND (? = 1 OR (key_id IS NOT NULL AND pending = 0))
     ON CONFLICT(user_id, device_id, day) DO UPDATE SET
       seconds = MAX(seconds, excluded.seconds),
       charts = MAX(charts, excluded.charts),
       api_calls = MAX(api_calls, excluded.api_calls)
     WHERE excluded.seconds > seconds OR excluded.charts > charts OR excluded.api_calls > api_calls`,
  ).bind(r.day, r.seconds, r.charts, r.api_calls, uid, dev, Number(owner)))
}

interface UserRow {
  email: string
  owner: number
  active_days: number
  seconds: number
  charts: number
  api_calls: number
}

export async function usageReport(db: D1Database, ownerId: string, now: number, count: number) {
  const from = beijingDay(now, count - 1)
  const to = beijingDay(now)
  // 多台设备的前台时间可能重叠，先按账号和北京日期封顶，再计算区间合计。
  const daily = `WITH daily AS (
    SELECT user_id, day, MIN(86400, SUM(seconds)) AS seconds, SUM(charts) AS charts, SUM(api_calls) AS api_calls
    FROM license_usage WHERE day BETWEEN ? AND ? AND (seconds > 0 OR charts > 0 OR api_calls > 0)
    GROUP BY user_id, day
  )`
  const [perDay, perUser] = await db.batch([
    db.prepare(`${daily}
      SELECT day, COUNT(*) AS users, SUM(seconds) AS seconds, SUM(charts) AS charts, SUM(api_calls) AS api_calls
      FROM daily WHERE user_id <> ? GROUP BY day ORDER BY day DESC`,
    ).bind(from, to, ownerId),
    db.prepare(`${daily}, totals AS (
      SELECT user_id, SUM(seconds) AS total_seconds,
             COUNT(*) FILTER (WHERE day >= ?) AS active_days,
             SUM(seconds) FILTER (WHERE day >= ?) AS seconds,
             SUM(charts) FILTER (WHERE day >= ?) AS charts,
             SUM(api_calls) FILTER (WHERE day >= ?) AS api_calls
      FROM daily GROUP BY user_id
    ), devices AS (
      SELECT user_id, MAX(key_id) AS key_id, MIN(first_seen) AS first_seen, MAX(last_seen) AS last_seen, COUNT(*) AS devices
      FROM license_devices WHERE pending = 0 GROUP BY user_id
    )
    SELECT u.email, u.id = ? AS owner, COALESCE(k.id, '') AS key_id, COALESCE(k.label, '') AS label,
           COALESCE(d.first_seen, 0) AS first_seen, COALESCE(d.last_seen, 0) AS last_seen,
           COALESCE(t.active_days, 0) AS active_days, COALESCE(t.seconds, 0) AS seconds,
           COALESCE(t.total_seconds, 0) AS total_seconds, COALESCE(t.charts, 0) AS charts,
           COALESCE(t.api_calls, 0) AS api_calls, COALESCE(d.devices, 0) AS devices
    FROM users u LEFT JOIN totals t ON t.user_id = u.id
    LEFT JOIN devices d ON d.user_id = u.id LEFT JOIN license_keys k ON k.id = d.key_id
    ORDER BY seconds DESC, u.email`,
    ).bind(beijingDay(now, 399), to, from, from, from, from, ownerId),
  ])
  const total = { users: 0, active_users: 0, seconds: 0, charts: 0, api_calls: 0 }
  const users = (perUser.results as unknown as UserRow[]).map(({ owner, ...row }) => {
    if (owner) return { ...row, owner: true, key_id: 'owner', label: '终极管理员' }
    total.users++
    if (row.active_days) total.active_users++
    total.seconds += row.seconds
    total.charts += row.charts
    total.api_calls += row.api_calls
    return row
  })
  return { from, to, total, days: perDay.results, users }
}
