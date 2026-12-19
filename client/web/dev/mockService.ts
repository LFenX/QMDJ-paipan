import type { ApiServiceStatus } from '../src/api/types.ts'

export interface MockServiceConfigPatch {
  reset?: boolean
  running?: boolean
  port?: number
  requests?: number
  error?: string
  busy_ports?: number[]
  open_failed?: boolean
}

export interface MockServiceResult {
  status: number
  body: unknown
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535
}

export class MockApiService {
  private running = false
  private port = 8765
  private requests = 0
  private error = ''
  private busyPorts = new Set<number>()
  private openFailed = false
  public openCount = 0

  getStatus(): ApiServiceStatus {
    return {
      running: this.running,
      port: this.port,
      url: this.running ? `http://127.0.0.1:${this.port}` : '',
      requests: this.requests,
      error: this.error,
    }
  }

  applyConfig(patch: MockServiceConfigPatch): ApiServiceStatus {
    if (patch.reset) {
      this.running = false
      this.port = 8765
      this.requests = 0
      this.error = ''
      this.busyPorts.clear()
      this.openFailed = false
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
}
