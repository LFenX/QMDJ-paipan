import type { ApiServiceStatus } from '../src/api/types.ts'

export const DEFAULT_LOCAL_CONCURRENCY = 4
export const DEFAULT_LOCAL_CORES = 16

export interface MockServiceConfigPatch {
  reset?: boolean
  running?: boolean
  port?: number
  requests?: number
  error?: string
  busy_ports?: number[]
  open_failed?: boolean
  concurrency?: number
  cores?: number
  omit_concurrency?: boolean
  concurrency_error?: { status?: number; code?: string; message?: string } | null
}

export interface MockServiceResult {
  status: number
  body: unknown
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535
}

function validConcurrency(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 256
}

export class MockApiService {
  private running = false
  private port = 8765
  private requests = 0
  private error = ''
  private busyPorts = new Set<number>()
  private openFailed = false
  private concurrency = DEFAULT_LOCAL_CONCURRENCY
  private cores = DEFAULT_LOCAL_CORES
  private omitConcurrency = false
  private concurrencyError: { status: number; code: string; message: string } | null = null
  public openCount = 0

  getStatus(): ApiServiceStatus {
    const base: ApiServiceStatus = {
      running: this.running,
      port: this.port,
      url: this.running ? `http://127.0.0.1:${this.port}` : '',
      requests: this.requests,
      error: this.error,
    }
    if (!this.omitConcurrency) {
      base.concurrency = this.concurrency
      base.cores = this.cores
    }
    return base
  }

  applyConfig(patch: MockServiceConfigPatch): ApiServiceStatus {
    if (patch.reset) {
      this.running = false
      this.port = 8765
      this.requests = 0
      this.error = ''
      this.busyPorts.clear()
      this.openFailed = false
      this.concurrency = DEFAULT_LOCAL_CONCURRENCY
      this.cores = DEFAULT_LOCAL_CORES
      this.omitConcurrency = false
      this.concurrencyError = null
      this.openCount = 0
    }
    if (typeof patch.running === 'boolean') this.running = patch.running
    if (typeof patch.port === 'number' && validPort(patch.port)) this.port = patch.port
    if (typeof patch.requests === 'number' && Number.isFinite(patch.requests) && patch.requests >= 0) {
      this.requests = Math.floor(patch.requests)
    }
    if (typeof patch.error === 'string') this.error = patch.error
    if (Array.isArray(patch.busy_ports)) {
      this.busyPorts = new Set(patch.busy_ports.filter((p) => typeof p === 'number' && Number.isInteger(p)))
    }
    if (typeof patch.open_failed === 'boolean') this.openFailed = patch.open_failed
    if (typeof patch.concurrency === 'number' && validConcurrency(patch.concurrency)) {
      this.concurrency = patch.concurrency
    }
    if (typeof patch.cores === 'number' && Number.isInteger(patch.cores) && patch.cores > 0) {
      this.cores = patch.cores
    }
    if (typeof patch.omit_concurrency === 'boolean') {
      this.omitConcurrency = patch.omit_concurrency
    }
    if (patch.concurrency_error === null) {
      this.concurrencyError = null
    } else if (patch.concurrency_error && typeof patch.concurrency_error === 'object') {
      this.concurrencyError = {
        status: patch.concurrency_error.status ?? 500,
        code: patch.concurrency_error.code ?? 'storage_error',
        message: patch.concurrency_error.message ?? '无法保存同时计算设置，请稍后重试',
      }
    }
    return this.getStatus()
  }

  start(body: Record<string, unknown>): MockServiceResult {
    let targetPort = this.port
    if (body.port !== undefined) {
      if (typeof body.port !== 'number' || !validPort(body.port)) {
        return {
          status: 400,
          body: { error: { code: 'invalid_port', message: '端口必须是 1024 到 65535 的整数' } },
        }
      }
      targetPort = body.port
    }
    if (this.running && targetPort === this.port) {
      return { status: 200, body: this.getStatus() }
    }
    if (this.busyPorts.has(targetPort)) {
      return {
        status: 409,
        body: {
          error: {
            code: 'port_in_use',
            message: `端口 ${targetPort} 已被占用或不可用，请换一个端口`,
          },
        },
      }
    }
    this.port = targetPort
    this.running = true
    this.error = ''
    return { status: 200, body: this.getStatus() }
  }

  stop(): MockServiceResult {
    this.running = false
    this.error = ''
    return { status: 200, body: this.getStatus() }
  }

  open(): MockServiceResult {
    if (this.running) {
      if (this.openFailed) {
        return {
          status: 500,
          body: {
            error: { code: 'open_failed', message: '无法打开浏览器，请复制服务地址访问' },
          },
        }
      }
      this.openCount += 1
    }
    return { status: 200, body: this.getStatus() }
  }

  setConcurrency(body: Record<string, unknown>): MockServiceResult {
    if (this.concurrencyError) {
      return {
        status: this.concurrencyError.status,
        body: {
          error: {
            code: this.concurrencyError.code,
            message: this.concurrencyError.message,
          },
        },
      }
    }
    if (typeof body.concurrency !== 'number' || !validConcurrency(body.concurrency)) {
      return {
        status: 400,
        body: {
          error: {
            code: 'invalid_concurrency',
            message: '同时计算数必须是 1 到 256 的整数',
          },
        },
      }
    }
    this.concurrency = body.concurrency
    return { status: 200, body: this.getStatus() }
  }
}
