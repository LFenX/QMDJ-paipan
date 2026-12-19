import assert from 'node:assert/strict'
import { test } from 'node:test'
import { download } from '../src/download.ts'
import { handleRequest } from '../src/index.ts'
import type { Env } from '../src/types.ts'

const endpoint = 'https://auth.example.com/download/'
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
  assert.deepEqual(calls, ['https://github.com/LFenX/QMDJ-paipan/releases/download/v0.2.10/qmdj-setup-0.2.10.exe', url])
  assert.equal(response.body, file.body)
  assert.equal(response.headers.get('Content-Length'), '3')
  assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="qmdj-setup-0.2.10.exe"')
  assert.equal(response.headers.has('Set-Cookie'), false)
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes)
})

test('其他方法、非法版本和额外参数均为 404', async () => {
  for (const path of ['', '1.2.3', 'v1.2', 'v1.2.03', 'v0.2.0-beta', 'v1.2.3.exe', 'v1.2.3/extra',
    'v0.2.0?url=https://example.com', 'v1.2.3%2fother', 'v1.2.3%0a', 'v' + '1'.repeat(70) + '.0.0']) {
    assert.equal((await handleRequest(new Request(endpoint + path), {} as Env)).status, 404)
  }
  for (const method of ['POST', 'HEAD', 'OPTIONS']) {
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
