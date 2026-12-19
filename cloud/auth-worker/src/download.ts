const versionPath = /^\/download\/(?:(android)\/)?v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/
const assets = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com'])
const repository = 'https://github.com/LFenX/QMDJ-paipan/releases/download/'

export async function download(request: Request, get: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url)
  const [, platform, version] = versionPath.exec(url.pathname) ?? []
  if (request.method !== 'GET' || !version || version.length > 64 || url.search || url.hash) {
    return new Response('没有这个安装包', { status: 404 })
  }

  const name = platform === 'android' ? `qmdj-android-${version}.apk` : `qmdj-setup-${version}.exe`
  let target = `${repository}v${version}/${name}`
  try {
    // 不转发客户端的认证、Cookie 或地址参数。只跟随 GitHub 自己返回的资源链接。
    for (let hop = 0; hop < 4; hop++) {
      const upstream = await get(target, {
        redirect: 'manual',
        headers: { 'User-Agent': 'QMDJ-paipan-updater', 'Accept-Encoding': 'identity' },
      })
      if (upstream.status === 200 && upstream.body) {
        const headers = new Headers({
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${name}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        })
        const size = upstream.headers.get('Content-Length')
        if (size && /^\d+$/.test(size) && !upstream.headers.has('Content-Encoding')) headers.set('Content-Length', size)
        return new Response(upstream.body, { headers })
      }

      await upstream.body?.cancel()
      if (upstream.status === 404) return new Response('没有这个安装包', { status: 404 })
      const location = upstream.headers.get('Location')
      if (!location || ![301, 302, 303, 307, 308].includes(upstream.status)) break
      const next = new URL(location)
      if (next.protocol !== 'https:' || next.username || next.password || !assets.has(next.host)) break
      target = next.href
    }
  } catch {
    // 签名下载地址不能进入错误正文或日志，客户端会改为直连 GitHub。
  }
  return new Response('下载暂时不可用', { status: 502 })
}
