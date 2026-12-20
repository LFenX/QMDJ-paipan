const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const versionPath = /^\/download\/(?:(android)\/)?v([^/]+)(\/SHA256SUMS)?$/
const assets = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com'])
const releases = 'https://github.com/LFenX/QMDJ-paipan/releases'
const headers = { 'User-Agent': 'QMDJ-paipan-updater', 'Accept-Encoding': 'identity' }
const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const notFound = () => new Response('没有这个安装包', { status: 404 })
const unavailable = () => new Response('下载暂时不可用', { status: 502 })

function stable(version: string) {
  return version.length <= 64 && versionPattern.test(version)
}

async function latest(get: typeof fetch) {
  const url = releases + '/latest'
  const res = await get(url, { redirect: 'manual', headers })
  await res.body?.cancel()
  const result = (version: string) => Response.json({ version }, { headers: noStore })
  if (res.status === 404) return result('')
  const location = res.headers.get('Location')
  if (!location || res.status < 300 || res.status >= 400) return unavailable()
  // 仅检查本仓库正式版的跳转目标，不跟随跳转读取网页。
  const target = new URL(location, url).href
  if (target === releases) return result('')
  const prefix = releases + '/tag/v'
  if (!target.startsWith(prefix)) return unavailable()
  const version = target.slice(prefix.length)
  return result(stable(version) ? version : '')
}

async function manifest(res: Response) {
  const limit = 64 << 10
  if (!res.body || Number(res.headers.get('Content-Length')) > limit) {
    await res.body?.cancel()
    return unavailable()
  }
  // 分块响应未必声明长度，必须在读完并确认大小后才能下发清单。
  const reader = res.body.getReader()
  const data = new Uint8Array(limit)
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > limit) {
      await reader.cancel()
      return unavailable()
    }
    data.set(value, size)
    size += value.length
  }
  return new Response(data.subarray(0, size), { headers: { ...noStore, 'Content-Type': 'text/plain; charset=utf-8' } })
}

export async function download(request: Request, get: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url)
  const head = request.method === 'HEAD'
  if ((!head && request.method !== 'GET') || url.search || url.hash) return notFound()

  try {
    if (url.pathname === '/download/latest') return head ? notFound() : await latest(get)
    const [, platform, version, sums] = versionPath.exec(url.pathname) ?? []
    if (!version || !stable(version) || (sums && (platform || head))) return notFound()
    const name = sums ? 'SHA256SUMS' : platform ? `qmdj-android-${version}.apk` : `qmdj-setup-${version}.exe`
    let target = `${releases}/download/v${version}/${name}`
    // 不转发客户端的认证、Cookie 或地址参数。只跟随 GitHub 自己返回的资源链接。
    for (let hop = 0; hop < 4; hop++) {
      const upstream = await get(target, { method: request.method, redirect: 'manual', headers })
      if (upstream.status === 200 && (head || upstream.body)) {
        if (sums) return await manifest(upstream)
        const output = new Headers({
          ...noStore,
          'Content-Type': platform ? 'application/vnd.android.package-archive' : 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${name}"`,
        })
        const size = upstream.headers.get('Content-Length')
        if (size && /^\d+$/.test(size) && !upstream.headers.has('Content-Encoding')) output.set('Content-Length', size)
        if (head) await upstream.body?.cancel()
        return new Response(head ? null : upstream.body, { headers: output })
      }

      await upstream.body?.cancel()
      if (upstream.status === 404) {
        if (sums) return notFound()
        // 没有标记的 404 也可能来自尚不支持 HEAD 的旧版转发服务。
        return new Response(head ? null : '没有这个安装包', {
          status: 404, headers: { ...noStore, 'X-QMDJ-Asset': 'missing' },
        })
      }
      const location = upstream.headers.get('Location')
      if (!location || ![301, 302, 303, 307, 308].includes(upstream.status)) break
      const next = new URL(location)
      if (next.protocol !== 'https:' || next.username || next.password || !assets.has(next.host)) break
      target = next.href
    }
  } catch {
    // 签名下载地址不能进入错误正文或日志，客户端会改用另一个来源。
  }
  return unavailable()
}
