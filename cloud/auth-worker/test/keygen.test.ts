import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('密钥命令只通过标准输入传递私钥，写入失败不打印密钥', t => {
  const base = fileURLToPath(new URL('../build/', import.meta.url))
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'keygen-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dev = join(root, 'dev')
  const bin = join(root, 'node_modules', 'wrangler', 'bin')
  mkdirSync(dev)
  mkdirSync(bin, { recursive: true })
  const script = join(dev, 'license-keygen.ts')
  copyFileSync(new URL('../dev/license-keygen.ts', import.meta.url), script)
  writeFileSync(join(root, 'wrangler.local.toml'), '')
  // 只运行临时替身，模拟意外回显以验证父进程不会把私钥写进日志。
  writeFileSync(join(bin, 'wrangler.js'), `
    const data = require('node:fs').readFileSync(0, 'utf8')
    const key = require('node:crypto').createPrivateKey({
      key: Buffer.from(data, 'base64'), format: 'der', type: 'pkcs8'
    })
    const args = process.argv.slice(2)
    if (key.asymmetricKeyType !== 'ed25519' ||
        args.slice(0, 4).join(' ') !== 'secret put LICENSE_SIGNING_KEY --config' ||
        args.length !== 5 || !args[4].endsWith('wrangler.local.toml') ||
        JSON.stringify(process.env).includes(data) || JSON.stringify(args).includes(data)) process.exit(2)
    process.stdout.write('不应转发')
    process.stderr.write('不应转发')
    if (process.env.FAIL_PUT) process.exit(1)
  `)
  for (const fail of [false, true]) {
    const result = spawnSync(process.execPath, [script], {
      cwd: root, env: { ...process.env, FAIL_PUT: fail ? '1' : '' }, encoding: 'utf8', windowsHide: true,
    })
    assert.equal(result.status, fail ? 1 : 0)
    assert.ok(!result.stderr.includes('不应转发'))
    assert.ok(fail ? !result.stdout : /^[A-Za-z0-9+/]{43}=$/.test(result.stdout.trim()))
  }
})
