import { RequestError } from './types.ts'

export const DAY = 86_400_000
export const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const encoder = new TextEncoder()

export function generateCode() {
  const bytes = new Uint8Array(32)
  const cutoff = 256 - 256 % ALPHABET.length
  let chars = ''
  while (chars.length < 20) {
    crypto.getRandomValues(bytes)
    for (const byte of bytes) {
      // 跳过末尾不足一组的数，保证每个字符的概率相同。
      if (byte < cutoff) chars += ALPHABET[byte % ALPHABET.length]
      if (chars.length === 20) break
    }
  }
  return 'QMDJ-' + chars.match(/.{5}/g)!.join('-')
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export async function signingKey(value?: string) {
  try {
    if (!value) throw new Error()
    const data = Uint8Array.from(atob(value), char => char.charCodeAt(0))
    return await crypto.subtle.importKey('pkcs8', data, 'Ed25519', false, ['sign'])
  } catch {
    throw new RequestError(503, 'network_error', '许可服务暂时不可用，请稍后再试')
  }
}

export async function issueLicense(
  key: CryptoKey, uid: string, dev: string, now: number, kid: string, label: string, exp: number, tail: string,
) {
  const ren = Math.min(now + 7 * DAY, exp || Infinity)
  const payload = { v: 1, kid, uid, dev, label, exp, ren, iat: now }
  const body = encode(encoder.encode(JSON.stringify(payload)))
  // Go 端先对第一段原文验签，再解码 JSON，避免两端重新序列化的差异。
  const signature = await crypto.subtle.sign('Ed25519', key, encoder.encode(body))
  return { state: 'active', token: body + '.' + encode(new Uint8Array(signature)), owner: kid === 'owner', tail }
}
