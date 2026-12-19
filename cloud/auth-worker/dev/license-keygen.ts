import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function createSigningKey(put: (encoded: string) => boolean) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const encoded = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  if (!put(encoded)) throw new Error('写入许可签名密钥失败')
  return Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64')
}

if (import.meta.main) {
  const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url))
  const config = fileURLToPath(new URL('../wrangler.local.toml', import.meta.url))
  if (!existsSync(wrangler) || !existsSync(config)) {
    console.error('请先按 README 安装本地 Wrangler 并准备 wrangler.local.toml。')
    process.exitCode = 1
  } else {
    try {
      const publicKey = createSigningKey(input => {
        // 不通过命令行、环境变量、文件或 shell 中转，也不转发子进程的错误原文。
        const result = spawnSync(process.execPath, [
          wrangler, 'secret', 'put', 'LICENSE_SIGNING_KEY', '--config', config,
        ], { input, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
        return !result.error && result.status === 0
      })
      console.log(publicKey)
    } catch {
      console.error('写入失败，请检查 Wrangler 登录状态和目标配置。')
      process.exitCode = 1
    }
  }
}
