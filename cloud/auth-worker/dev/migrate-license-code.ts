import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

type Column = { name: string; type: string; notnull: number; dflt_value: string | null }

export function migrateLicenseCode(execute: (sql: string) => string) {
  function query(sql: string): Column[] {
    const reply = JSON.parse(execute(sql))
    if (!Array.isArray(reply) || reply.length !== 1 || reply[0]?.success !== true || !Array.isArray(reply[0].results)) {
      throw new Error('无法确认数据库响应')
    }
    return reply[0].results
  }
  function ready() {
    const columns = query('PRAGMA table_info(license_keys)')
    if (!columns.some(c => c.name === 'key_hash')) throw new Error('未找到激活码表')
    const code = columns.find(c => c.name === 'code')
    if (!code) return false
    if (code.type.toUpperCase() !== 'TEXT' || code.notnull !== 1 || code.dflt_value !== "''") {
      throw new Error('现有列与预期不符')
    }
    return true
  }
  if (ready()) return false
  try {
    query("ALTER TABLE license_keys ADD COLUMN code TEXT NOT NULL DEFAULT ''")
  } catch {
    // 另一进程已加列或写入后回包丢失时，只根据复查结果判定。
    if (ready()) return false
    throw new Error('加列失败')
  }
  if (!ready()) throw new Error('加列后检查失败')
  return true
}

if (import.meta.main) {
  const cli = fileURLToPath(new URL('../node_modules/wrangler/wrangler-dist/cli.js', import.meta.url))
  const config = fileURLToPath(new URL('../wrangler.local.toml', import.meta.url))
  if (process.argv.length !== 3 || process.argv[2] !== '--remote' || !existsSync(cli) || !existsSync(config)) {
    console.error('请按 README 核对本地 Wrangler、配置文件和 --remote 参数。')
    process.exitCode = 1
  } else {
    try {
      const added = migrateLicenseCode(sql => {
        const result = spawnSync(process.execPath, [
          cli, 'd1', 'execute', 'qmdj-auth', '--remote', '--config', config, '--json', '--command', sql,
        ], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 90000, windowsHide: true })
        if (result.error || result.status !== 0) throw new Error('无法执行迁移')
        return result.stdout
      })
      console.log(added ? '激活码密文列已添加并核对。' : '激活码密文列已存在，核对通过。')
    } catch {
      // 不转发可能带有本机路径、账号或数据库编号的命令输出。
      console.error('未能确认激活码密文列。请保持原版服务运行，检查配置、权限和表结构后重试。')
      process.exitCode = 1
    }
  }
}
