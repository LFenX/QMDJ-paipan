import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import type { GanzhiInput, PaipanChart, SolarInput, Update } from '../src/api/types.ts'
import { CalendarMockError, getCalendarNow, getLunarYear } from './calendar.ts'
import { MockAccountService } from './mockAccount.ts'
import type { DevConfigPatch } from './mockAccount.ts'
import { MockLicenseService } from './mockLicense.ts'
import type { MockLicenseConfigPatch } from './mockLicense.ts'
import { MockOfficialApiService } from './mockOfficial.ts'
import type { MockOfficialConfigPatch } from './mockOfficial.ts'
import { MockApiService } from './mockService.ts'
import type { MockServiceConfigPatch } from './mockService.ts'

const DEFAULT_DEV_TOKEN = 'dev-token'

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(payload)
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks)
}

function parseJsonObject(raw: Buffer): { value?: Record<string, unknown>; error?: string } {
  if (raw.length === 0) return { value: {} }
  try {
    const parsed: unknown = JSON.parse(raw.toString('utf-8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { error: '请求体必须是 JSON 对象' }
    }
    return { value: parsed as Record<string, unknown> }
  } catch {
    return { error: '请求体不是合法的 JSON' }
  }
}

class PythonPaipanProxy {
  private child: ChildProcessWithoutNullStreams | null = null
  private originPromise: Promise<string> | null = null

  private resolveExternalUrl(): string | null {
    const configured = process.env.QMDJ_PAIPAN_URL?.trim()
    return configured ? configured.replace(/\/+$/, '') : null
  }

  private async ensureOrigin(): Promise<string> {
    const external = this.resolveExternalUrl()
    if (external) return external
    if (this.originPromise) return this.originPromise

    this.originPromise = new Promise<string>((resolveOrigin, rejectOrigin) => {
      const scriptPath = resolve(import.meta.dirname, '../../../python/qmdj_paipan.py')
      const pythonBin = process.env.PYTHON || 'python'
      const proc = spawn(pythonBin, [scriptPath, 'serve', '--host', '127.0.0.1', '--port', '0'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      this.child = proc

      let stdoutBuf = ''
      let stderrBuf = ''
      let settled = false

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.stop()
        rejectOrigin(new Error('启动 Python 排盘服务超时'))
      }, 10_000)

      proc.stdout.setEncoding('utf-8')
      proc.stdout.on('data', (chunk: string) => {
        stdoutBuf += chunk
        const match = stdoutBuf.match(/http:\/\/127\.0\.0\.1:\d+/)
        if (match && !settled) {
          settled = true
          clearTimeout(timer)
          resolveOrigin(match[0])
        }
      })

      proc.stderr.setEncoding('utf-8')
      proc.stderr.on('data', (chunk: string) => {
        stderrBuf += chunk
      })

      proc.once('exit', (code) => {
        this.child = null
        this.originPromise = null
        if (!settled) {
          settled = true
          clearTimeout(timer)
          rejectOrigin(new Error(`Python 排盘服务已退出（code=${code}）：${stderrBuf.trim()}`))
        }
      })

      proc.once('error', (err) => {
        this.child = null
        this.originPromise = null
        if (!settled) {
          settled = true
          clearTimeout(timer)
          rejectOrigin(err)
        }
      })
    })

    return this.originPromise
  }

  async forward(req: IncomingMessage, res: ServerResponse, rawBody: Buffer): Promise<void> {
    try {
      const origin = await this.ensureOrigin()
      const targetUrl = `${origin}${req.url || ''}`
      const method = req.method || 'GET'
      const upstream = await fetch(targetUrl, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? new Uint8Array(rawBody) : undefined,
      })
      const text = await upstream.text()
      res.statusCode = upstream.status
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(text)
    } catch {
      sendJson(res, 502, {
        error: { code: 'network_error', message: '无法连接开发用 Python 排盘服务' },
      })
    }
  }

  async computeGanzhiNow(solar: SolarInput): Promise<GanzhiInput | undefined> {
    try {
      const origin = await this.ensureOrigin()
      const res = await fetch(`${origin}/api/paipan/solar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(solar),
      })
      if (!res.ok) return undefined
      const chart = (await res.json()) as PaipanChart
      if (!chart?.pillars || !chart?.jieqi) return undefined
      return {
        year: chart.pillars.year,
        month: chart.pillars.month,
        day: chart.pillars.day,
        hour: chart.pillars.hour,
        jieqi: chart.jieqi,
      }
    } catch {
      return undefined
    }
  }

  stop(): void {
    if (this.child && !this.child.killed) {
      this.child.kill()
    }
    this.child = null
    this.originPromise = null
  }
}

export function createDevMockPlugin(): Plugin {
  const expectedToken = process.env.QMDJ_DEV_TOKEN?.trim() || DEFAULT_DEV_TOKEN
  const accountService = new MockAccountService({
    signedIn: process.env.QMDJ_MOCK_SIGNED_OUT !== '1',
    configured: process.env.QMDJ_MOCK_UNCONFIGURED !== '1',
    offline: process.env.QMDJ_MOCK_OFFLINE === '1',
  })
  const paipanProxy = new PythonPaipanProxy()
  const mockApiService = new MockApiService()
  const mockOfficialService = new MockOfficialApiService()
  const mockLicenseService = new MockLicenseService()
  let includeGanzhiNow = process.env.QMDJ_MOCK_NO_GANZHI !== '1'
  const defaultUpdate = (): Update => ({
    state: 'dev',
    current: accountService.getApp().version,
    version: '',
    during: '',
    message: '',
    done: 0,
    size: 0,
    checked_at: 0,
  })
  let mockUpdate: Update = defaultUpdate()

  return {
    name: 'qmdj-dev-mock-api',
    // Strictly serve-only so mock endpoints and calendar/account fixtures never enter dist/.
    apply: 'serve',
    configureServer(server) {
      const cleanup = () => paipanProxy.stop()
      server.httpServer?.once('close', cleanup)
      process.once('exit', cleanup)

      server.middlewares.use(async (req, res, next) => {
        // Mirror img-src / font-src restrictions from client/internal/api/server.go in dev so
        // blob: URLs or external image/font loads fail immediately during local development.
        res.setHeader(
          'Content-Security-Policy',
          "img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        )

        const rawUrl = req.url || '/'
        if (!rawUrl.startsWith('/api/')) {
          next()
          return
        }

        const parsedUrl = new URL(rawUrl, 'http://127.0.0.1')
        const pathname = parsedUrl.pathname
        const method = (req.method || 'GET').toUpperCase()

        if (pathname === '/api/__dev/config' && method === 'POST') {
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          if (parsed.value.reset === true) {
            includeGanzhiNow = true
            mockUpdate = defaultUpdate()
            mockApiService.applyConfig({ reset: true })
            mockOfficialService.applyConfig({ reset: true })
            mockLicenseService.applyConfig({ reset: true })
          }
          if (typeof parsed.value.include_ganzhi === 'boolean') {
            includeGanzhiNow = parsed.value.include_ganzhi
          }
          if (typeof parsed.value.update === 'object' && parsed.value.update !== null) {
            mockUpdate = {
              ...mockUpdate,
              ...(parsed.value.update as Partial<Update>),
            }
          }
          if (typeof parsed.value.service === 'object' && parsed.value.service !== null) {
            mockApiService.applyConfig(parsed.value.service as MockServiceConfigPatch)
          }
          if (typeof parsed.value.official === 'object' && parsed.value.official !== null) {
            mockOfficialService.applyConfig(parsed.value.official as MockOfficialConfigPatch)
          }
          if (typeof parsed.value.license === 'object' && parsed.value.license !== null) {
            mockLicenseService.applyConfig(parsed.value.license as MockLicenseConfigPatch)
          }
          sendJson(res, 200, {
            ...accountService.applyDevConfig(parsed.value as DevConfigPatch),
            include_ganzhi: includeGanzhiNow,
            update: mockUpdate,
            service: mockApiService.getStatus(),
            official: mockOfficialService.snapshot(),
            license: mockLicenseService.getLicense(),
          })
          return
        }

        const auth = req.headers.authorization || ''
        if (auth !== `Bearer ${expectedToken}`) {
          sendJson(res, 401, {
            error: { code: 'bad_token', message: '启动令牌无效，请重新打开程序' },
          })
          return
        }

        if (pathname === '/api/app' && method === 'GET') {
          sendJson(res, 200, accountService.getApp())
          return
        }

        if (pathname === '/api/service' && method === 'GET') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          if (mockLicenseService.isBlocked()) {
            sendJson(res, 403, { error: { code: 'license_required', message: '请先激活程序' } })
            return
          }
          sendJson(res, 200, mockApiService.getStatus())
          return
        }

        if (pathname.startsWith('/api/service/') && method === 'POST') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          if (mockLicenseService.isBlocked()) {
            sendJson(res, 403, { error: { code: 'license_required', message: '请先激活程序' } })
            return
          }
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          const action = pathname.slice('/api/service/'.length)
          if (action === 'start') {
            const out = mockApiService.start(parsed.value)
            sendJson(res, out.status, out.body)
            return
          }
          if (action === 'stop') {
            const out = mockApiService.stop()
            sendJson(res, out.status, out.body)
            return
          }
          if (action === 'open') {
            const out = mockApiService.open()
            sendJson(res, out.status, out.body)
            return
          }
          if (action === 'concurrency') {
            const out = mockApiService.setConcurrency(parsed.value)
            sendJson(res, out.status, out.body)
            return
          }
        }

        if (pathname === '/api/official' && method === 'GET') {
          if (mockOfficialService.getForcedError()) {
            const out = mockOfficialService.list()
            sendJson(res, out.status, out.body)
            return
          }
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录账号' } })
            return
          }
          if (mockLicenseService.isBlocked()) {
            sendJson(res, 403, { error: { code: 'license_required', message: '当前账号尚未激活有效激活码' } })
            return
          }
          if (accountService.getAccount().offline) {
            sendJson(res, 502, {
              error: { code: 'network_error', message: '无法连接官方账号服务，请检查网络后重试' },
            })
            return
          }
          const out = mockOfficialService.list()
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/official/keys' && method === 'POST') {
          if (mockOfficialService.getForcedError()) {
            const out = mockOfficialService.create({})
            sendJson(res, out.status, out.body)
            return
          }
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录账号' } })
            return
          }
          if (mockLicenseService.isBlocked()) {
            sendJson(res, 403, { error: { code: 'license_required', message: '当前账号尚未激活有效激活码' } })
            return
          }
          if (accountService.getAccount().offline) {
            sendJson(res, 502, {
              error: { code: 'network_error', message: '无法连接官方账号服务，请检查网络后重试' },
            })
            return
          }
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          const out = mockOfficialService.create(parsed.value)
          sendJson(res, out.status, out.body)
          return
        }

        const deleteOfficialMatch =
          method === 'POST' ? pathname.match(/^\/api\/official\/keys\/([^/]+)\/delete$/) : null
        if (deleteOfficialMatch) {
          if (mockOfficialService.getForcedError()) {
            const out = mockOfficialService.delete(decodeURIComponent(deleteOfficialMatch[1]))
            sendJson(res, out.status, out.body)
            return
          }
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录账号' } })
            return
          }
          if (mockLicenseService.isBlocked()) {
            sendJson(res, 403, { error: { code: 'license_required', message: '当前账号尚未激活有效激活码' } })
            return
          }
          if (accountService.getAccount().offline) {
            sendJson(res, 502, {
              error: { code: 'network_error', message: '无法连接官方账号服务，请检查网络后重试' },
            })
            return
          }
          const out = mockOfficialService.delete(decodeURIComponent(deleteOfficialMatch[1]))
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/official/open' && method === 'POST') {
          const out = mockOfficialService.open()
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/license' && method === 'GET') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          sendJson(res, 200, mockLicenseService.getLicense())
          return
        }

        if (pathname === '/api/license/activate' && method === 'POST') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          const out = mockLicenseService.activate(parsed.value.key, accountService.getAccount().email)
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/admin/keys' && method === 'GET') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          const out = mockLicenseService.listKeys()
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/admin/keys' && method === 'POST') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          const out = mockLicenseService.createKey(parsed.value)
          sendJson(res, out.status, out.body)
          return
        }

        const removeDevMatch =
          method === 'POST' ? pathname.match(/^\/api\/admin\/keys\/([^/]+)\/devices\/([^/]+)\/remove$/) : null
        if (removeDevMatch) {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          const out = mockLicenseService.removeDevice(
            decodeURIComponent(removeDevMatch[1]),
            decodeURIComponent(removeDevMatch[2]),
          )
          sendJson(res, out.status, out.body)
          return
        }

        const updateKeyMatch = method === 'POST' ? pathname.match(/^\/api\/admin\/keys\/([^/]+)$/) : null
        if (updateKeyMatch) {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          const out = mockLicenseService.updateKey(decodeURIComponent(updateKeyMatch[1]), parsed.value)
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/admin/usage' && method === 'GET') {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录' } })
            return
          }
          const daysParam = Number(parsedUrl.searchParams.get('days') || '30')
          const out = mockLicenseService.getUsage(daysParam)
          sendJson(res, out.status, out.body)
          return
        }

        if (pathname === '/api/update' && method === 'GET') {
          sendJson(res, 200, mockUpdate)
          return
        }

        if (pathname.startsWith('/api/update/') && method === 'POST') {
          const action = pathname.slice('/api/update/'.length)
          if (action === 'check' && mockUpdate.state !== 'dev') {
            mockUpdate = { ...mockUpdate, checked_at: Date.now() }
          } else if (action === 'download' && (mockUpdate.state === 'available' || mockUpdate.state === 'error')) {
            mockUpdate = {
              ...mockUpdate,
              state: 'downloading',
              during: '',
              message: '',
              done: mockUpdate.size > 0 ? Math.floor(mockUpdate.size / 2) : 0,
            }
          } else if (action === 'cancel' && mockUpdate.state === 'downloading') {
            mockUpdate = { ...mockUpdate, state: 'available', done: 0 }
          } else if (action === 'apply' && mockUpdate.state === 'ready') {
            mockUpdate = { ...mockUpdate, state: 'applying' }
          }
          sendJson(res, 200, mockUpdate)
          return
        }

        if (pathname === '/api/account' && method === 'GET') {
          sendJson(res, 200, accountService.getAccount())
          return
        }

        if (pathname.startsWith('/api/account/') && method === 'POST') {
          const parsed = parseJsonObject(await readBody(req))
          if (parsed.error || !parsed.value) {
            sendJson(res, 400, { error: { code: 'bad_request', message: parsed.error } })
            return
          }
          const body = parsed.value
          if (pathname === '/api/account/code') {
            const out = accountService.sendCode(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/register') {
            const out = accountService.register(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/login/code') {
            const out = accountService.loginWithCode(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/login/password') {
            const out = accountService.loginWithPassword(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/password/reset') {
            const out = accountService.resetPassword(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/password') {
            const out = accountService.updatePassword(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/avatar') {
            const out = accountService.updateAvatar(body)
            sendJson(res, out.status, out.body)
            return
          }
          if (pathname === '/api/account/logout') {
            const out = accountService.logout()
            sendJson(res, out.status, out.body)
            return
          }
        }

        if (pathname === '/api/calendar/lunar-year' && method === 'GET') {
          const yearParam = parsedUrl.searchParams.get('year') || ''
          if (!/^\d{4}$/.test(yearParam)) {
            sendJson(res, 400, { error: { code: 'bad_request', message: '年份参数无效' } })
            return
          }
          try {
            sendJson(res, 200, getLunarYear(Number(yearParam)))
          } catch (err) {
            if (err instanceof CalendarMockError) {
              sendJson(res, 400, { error: { code: err.code, message: err.message } })
              return
            }
            sendJson(res, 500, { error: { code: 'bad_request', message: '历表读取失败' } })
          }
          return
        }

        if (pathname === '/api/calendar/now' && method === 'GET') {
          try {
            // Match Go backend's UTC+8 Beijing timezone regardless of host machine timezone.
            const bj = new Date(Date.now() + 8 * 60 * 60 * 1000)
            const now = getCalendarNow(
              new Date(
                bj.getUTCFullYear(),
                bj.getUTCMonth(),
                bj.getUTCDate(),
                bj.getUTCHours(),
                bj.getUTCMinutes(),
                bj.getUTCSeconds(),
              ),
            )
            if (includeGanzhiNow) {
              const ganzhi = await paipanProxy.computeGanzhiNow(now.solar)
              if (ganzhi) now.ganzhi = ganzhi
            }
            sendJson(res, 200, now)
          } catch (err) {
            if (err instanceof CalendarMockError) {
              sendJson(res, 400, { error: { code: err.code, message: err.message } })
              return
            }
            sendJson(res, 500, { error: { code: 'bad_request', message: '获取当前时间失败' } })
          }
          return
        }

        if (pathname.startsWith('/api/paipan/')) {
          if (!accountService.isSignedIn()) {
            sendJson(res, 403, { error: { code: 'sign_in_required', message: '请先登录账号' } })
            return
          }
          if (mockLicenseService.isBlocked()) {
            sendJson(res, 403, { error: { code: 'license_required', message: '请先激活程序' } })
            return
          }
          const rawBody = method === 'POST' ? await readBody(req) : Buffer.alloc(0)
          await paipanProxy.forward(req, res, rawBody)
          return
        }

        sendJson(res, 404, { error: { code: 'not_found', message: '没有这个接口' } })
      })
    },
  }
}
