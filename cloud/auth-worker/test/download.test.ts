import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { download } from '../src/download.ts'
import { handleRequest } from '../src/index.ts'
import type { Env } from '../src/types.ts'

const root = 'https://auth.example.com/download/'
for (const [platform, prefix, name, mime] of [
  ['Windows', '', 'qmdj-setup-0.2.10.exe', 'application/octet-stream'],
  ['安卓', 'android/', 'qmdj-android-0.2.10.apk', 'application/vnd.android.package-archive'],
]) {
  describe(platform, () => {
    const endpoint = root + prefix
    const req = new Request(endpoint + 'v0.2.10', { headers: { Cookie: 'test', 'X-Example': 'demo' } })

    test('只转发本仓库严格版本对应的安装包，不带客户端请求头，响应直接使用数据流', async () => {
      const bytes = new Uint8Array([1, 2, 3])
      const file = new Response(bytes, { headers: { 'Content-Length': '3', 'Set-Cookie': 'test' } })
      const url = 'https://release-assets.githubusercontent.com/download/example'
      const calls: string[] = []
      const response = await download(req, async (input, init) => {
        calls.push(String(input))
        assert.equal(init?.redirect, 'manual')
        const headers = new Headers(init?.headers)
        assert.equal(headers.has('Cookie'), false)
        assert.equal(headers.has('X-Example'), false)
        return calls.length === 1 ? Response.redirect(url, 302) : file
      })
      assert.deepEqual(calls, ['https://github.com/LFenX/QMDJ-paipan/releases/download/v0.2.10/' + name, url])
      assert.equal(response.body, file.body)
      assert.equal(response.headers.get('Content-Length'), '3')
      assert.equal(response.headers.get('Content-Disposition'), `attachment; filename="${name}"`)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      assert.equal(response.headers.get('Content-Type'), mime)
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
      assert.equal(response.headers.has('Set-Cookie'), false)
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes)
    })

    test('HEAD 通过相同的跳转白名单探测大小，不传输安装包', async () => {
      const call = new Request(req.url, { method: 'HEAD', headers: req.headers })
      const url = 'https://objects.githubusercontent.com/package'
      const calls: string[] = []
      const res = await download(call, async (input, init) => {
        calls.push(String(input))
        assert.equal(init?.method, 'HEAD')
        assert.equal(init?.redirect, 'manual')
        assert.equal(new Headers(init?.headers).has('Cookie'), false)
        return calls.length === 1 ? Response.redirect(url) : new Response(null, { headers: { 'Content-Length': '123456' } })
      })
      assert.deepEqual(calls, ['https://github.com/LFenX/QMDJ-paipan/releases/download/v0.2.10/' + name, url])
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('Content-Type'), mime)
      assert.equal(res.headers.get('Content-Disposition'), `attachment; filename="${name}"`)
      assert.equal(res.headers.get('Content-Length'), '123456')
      assert.equal(res.headers.get('Cache-Control'), 'no-store')
      assert.equal(res.body, null)
      const missing = await download(call, async () => new Response(null, { status: 404 }))
      assert.equal(missing.status, 404)
      assert.equal(missing.headers.get('X-QMDJ-Asset'), 'missing')
      assert.equal(missing.body, null)
    })

    test('其他方法、非法版本和额外参数均为 404', async () => {
      for (const path of ['', '1.2.3', 'v1.2', 'v1.2.03', 'v0.2.0-beta', 'v1.2.3.exe', 'v1.2.3.apk', 'v1.2.3/extra',
        'v0.2.0?url=https://example.com', 'v1.2.3%2fother', 'v1.2.3%0a', 'v' + '1'.repeat(70) + '.0.0']) {
        assert.equal((await handleRequest(new Request(endpoint + path), {} as Env)).status, 404)
      }
      for (const method of ['POST', 'OPTIONS']) {
        assert.equal((await handleRequest(new Request(req.url, { method }), {} as Env)).status, 404)
      }
    })

    test('拒绝非 GitHub 资源地址和循环跳转，缺包返回 404，异常返回 502', async () => {
      for (const url of ['https://example.com/file', 'http://release-assets.githubusercontent.com/test',
        'https://objects.githubusercontent.com.example.com/file', 'https://objects.githubusercontent.com:8080/file']) {
        let calls = 0
        const result = await download(req, async () => { calls++; return Response.redirect(url, 302) })
        assert.equal(result.status, 502)
        assert.equal(calls, 1)
      }
      let calls = 0
      const loop = await download(req, async () => { calls++; return Response.redirect('https://objects.githubusercontent.com/example', 302) })
      assert.equal(loop.status, 502)
      assert.equal(calls, 4)
      assert.equal((await download(req, async () => new Response(null, { status: 404 }))).status, 404)
      assert.equal((await download(req, async () => { throw new Error('test') })).status, 502)
    })
  })
}

test('只接受预定的平台路径，不可指定资源名或校验清单', async () => {
  for (const path of ['ios/v1.2.3', 'windows/v1.2.3', 'Android/v1.2.3', 'android//v1.2.3',
    'android/v1.2.3/SHA256SUMS', 'android/v1.2.3/qmdj-setup-1.2.3.exe', 'android%2Fv1.2.3']) {
    const res = await handleRequest(new Request(root + path), {} as Env)
    assert.equal(res.status, 404)
    assert.equal(res.headers.has('X-QMDJ-Asset'), false)
  }
})

const releases = 'https://github.com/LFenX/QMDJ-paipan/releases'

test('只读取最新发布的跳转目标，空版本和上游故障有不同的返回值', async () => {
  const req = new Request(root + 'latest', { headers: { Cookie: 'test', Authorization: 'example' } })
  for (const [location, want] of [
    [releases + '/tag/v1.20.300', '1.20.300'],
    ['/LFenX/QMDJ-paipan/releases/tag/v0.2.1', '0.2.1'],
    [releases, ''], [releases + '/tag/v01.2.3', ''], [releases + '/tag/v1.2.3-beta', ''],
    [releases + '/tag/v1.2.3?extra', ''], [releases + '/tag/v' + '9'.repeat(65) + '.1.1', ''],
  ]) {
    const res = await download(req, async (input, init) => {
      assert.equal(input, releases + '/latest')
      assert.equal(init?.redirect, 'manual')
      const headers = new Headers(init?.headers)
      assert.equal(headers.has('Cookie') || headers.has('Authorization'), false)
      return new Response(null, { status: 302, headers: { Location: location } })
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(await res.json(), { version: want })
  }
  const empty = await download(req, async () => new Response(null, { status: 404 }))
  assert.deepEqual(await empty.json(), { version: '' })
  for (const response of [
    new Response('upstream error'), new Response(null, { status: 503 }), new Response(null, { status: 302 }),
    Response.redirect('https://example.com/tag/v1.2.3'), Response.redirect(releases + '/tag/1.2.3'),
  ]) {
    assert.equal((await download(req, async () => response)).status, 502)
  }
})

test('校验清单不允许附加路径或参数，清单和查版本只接受 GET', async () => {
  for (const path of ['latest', 'v1.2.3/SHA256SUMS']) {
    for (const method of ['HEAD', 'POST', 'OPTIONS']) {
      assert.equal((await handleRequest(new Request(root + path, { method }), {} as Env)).status, 404)
    }
    for (const suffix of ['?source=other', '/extra', '#test']) {
      assert.equal((await handleRequest(new Request(root + path + suffix), {} as Env)).status, 404)
    }
  }
})

test('仅转发本仓库校验清单，声明长度和实际长度都不能超过 64 KB', async () => {
  const req = new Request(root + 'v1.2.3/SHA256SUMS')
  const limit = 64 << 10
  const asset = 'https://release-assets.githubusercontent.com/sums'
  const calls: string[] = []
  const res = await download(req, async (input, init) => {
    calls.push(String(input))
    assert.equal(init?.method, 'GET')
    return calls.length === 1 ? Response.redirect(asset) : new Response('a'.repeat(limit))
  })
  assert.deepEqual(calls, [releases + '/download/v1.2.3/SHA256SUMS', asset])
  assert.equal(res.headers.get('Cache-Control'), 'no-store')
  assert.equal(await res.text(), 'a'.repeat(limit))
  const chunks = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(limit)); c.enqueue(new Uint8Array(1)); c.close() } })
  for (const file of [new Response('a', { headers: { 'Content-Length': String(limit + 1) } }),
    new Response(chunks), Response.redirect('https://example.com/SHA256SUMS')]) {
    assert.equal((await download(req, async () => file)).status, 502)
  }
  assert.equal((await download(req, async () => new Response(null, { status: 404 }))).status, 404)
})
