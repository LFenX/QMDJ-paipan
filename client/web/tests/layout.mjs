import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webDir = path.resolve(__dirname, '..')

const args = new Set(process.argv.slice(2))
const isCi = args.has('--ci') || process.env.LAYOUT_CI === '1'
const onlyBoard = args.has('--board-only')
const onlyOther = args.has('--other-only')
const nowDelayMs = Number(process.env.LAYOUT_NOW_DELAY_MS || '0')

const WIN10_FONT_CSS = `:root{--sans:'Segoe UI','Microsoft YaHei UI',sans-serif!important;--serif:Georgia,'SimSun',serif!important;--mono:Consolas,'Microsoft YaHei UI',monospace!important}`
const DAY_MS = 86_400_000
const LONG_EMAIL = 'a.very.long.account.name.for.test@example.com'
const DEV_TOKEN = 'dev-token'

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      server.close((err) => (err ? reject(err) : resolve(port)))
    })
  })
}

async function waitForServer(url, timeoutMs = 25_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // Server still booting.
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`Vite dev server did not start within ${timeoutMs}ms`)
}

async function launchBrowser() {
  try {
    return await chromium.launch({ channel: 'msedge', headless: true })
  } catch {
    return await chromium.launch({ headless: true })
  }
}

/*
 * In-page geometric audit for text/text overlap, text/control overlap,
 * button text spill or unexpected wrap, non-ellipsis clipping, viewport overflow,
 * and document-level horizontal scrolling.
 */
async function checkLayoutInPage() {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const out = new Set()
  const items = []
  const name = (el) => {
    const host = el.closest('[class]')
    if (!host) return el.tagName.toLowerCase()
    const raw = typeof host.className === 'string' ? host.className : host.className?.baseVal ?? ''
    return raw.trim().split(/\s+/)[0] || el.tagName.toLowerCase()
  }

  const isOpaqueBg = (el) => {
    const bg = getComputedStyle(el).backgroundColor
    if (!bg || bg === 'transparent') return false
    const rgba = bg.match(/^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/)
    if (rgba) return parseFloat(rgba[1]) >= 0.85
    return /^rgb\(/.test(bg)
  }

  // Two elements separated by an opaque ancestor (e.g. a popover/dialog/sheet)
  // that wraps only one of them are intentionally layered, not overlapping.
  const separatedByPopup = (stack, elA, elB) => {
    const ia = stack.findIndex((k) => k === elA || elA.contains(k))
    const ib = stack.findIndex((k) => k === elB || elB.contains(k))
    if (ia < 0 && ib < 0) return true
    const lo = Math.min(ia < 0 ? 0 : ia, ib < 0 ? 0 : ib)
    const hi = Math.max(ia < 0 ? stack.length - 1 : ia, ib < 0 ? stack.length - 1 : ib)
    for (let k = lo; k < hi; k++) {
      const layer = stack[k]
      if (!isOpaqueBg(layer)) continue
      const inA = layer.contains(elA)
      const inB = layer.contains(elB)
      if (inA !== inB) return true
    }
    return false
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.data.trim()
    const el = node.parentElement
    if (
      !text ||
      !el ||
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      el.closest('script,style,option,.sr-only,[class*=sr-only]')
    ) {
      continue
    }

    const range = document.createRange()
    range.selectNodeContents(node)
    const rects = [...range.getClientRects()]
    for (const b of rects) {
      if (b.width < 2 || b.height < 2) continue
      const box = { l: b.left, t: b.top, r: b.right, b: b.bottom }
      let cut = ''
      let hiddenWholeEchoItem = false

      for (let p = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p)
        if (s.display === 'inline') continue
        const c = p.getBoundingClientRect()

        if (s.overflowX !== 'visible') {
          if (
            s.overflowX === 'hidden' &&
            s.textOverflow !== 'ellipsis' &&
            (box.r > c.right + 1.5 || box.l < c.left - 1.5)
          ) {
            cut ||= `x:${name(p)}`
          }
          box.l = Math.max(box.l, c.left)
          box.r = Math.min(box.r, c.right)
        }

        if (s.overflowY !== 'visible') {
          if (s.overflowY === 'hidden') {
            // .qm-echo intentionally hides whole wrapped items below line 1;
            // only allow an item when 0px of it peeks into the visible line.
            if (p.classList.contains('qm-echo') && b.top >= c.bottom - 0.5) {
              hiddenWholeEchoItem = true
              break
            }
            if (box.b > c.bottom + 4 || box.t < c.top - 4) {
              cut ||= `y:${name(p)}`
            }
          }
          box.t = Math.max(box.t, c.top)
          box.b = Math.min(box.b, c.bottom)
        }

        if (s.position === 'fixed') break
      }

      if (hiddenWholeEchoItem) continue
      if (cut) out.add(`CUT ${name(el)} "${text.slice(0, 14)}" ${cut}`)
      if (box.r - box.l < 2 || box.b - box.t < 2) continue
      if (box.r > innerWidth + 1 || box.l < -1) {
        out.add(`OUT ${name(el)} "${text.slice(0, 14)}"`)
      }

      const fs = parseFloat(getComputedStyle(el).fontSize)
      const mid = (box.t + box.b) / 2
      const h = Math.min(box.b - box.t, fs * 1.02)
      items.push({ e: el, t: text, n: node, l: box.l, r: box.r, t0: mid - h / 2, b0: mid + h / 2 })

      const btn = el.closest('button,[role=tab]')
      if (btn) {
        const c = btn.getBoundingClientRect()
        if (b.left < c.left - 1 || b.right > c.right + 1 || b.top < c.top - 2 || b.bottom > c.bottom + 2) {
          out.add(`SPILL ${name(btn)} "${text.slice(0, 14)}"`)
        }
        if (rects.length > 1 && text.length < 10) {
          out.add(`WRAP ${name(btn)} "${text}"`)
        }
      }
    }
  }

  // Also verify compact paipan field inputs never clip their displayed values.
  for (const input of document.querySelectorAll('input.qm-field-input')) {
    if (!input.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    if (input.scrollWidth > input.clientWidth + 1.5) {
      out.add(`CUT qm-field-input "${String(input.value || '').slice(0, 14)}" x:input`)
    }
  }

  const boxes = [...document.querySelectorAll('button,input,select,.qm-legend span,img,svg')]
    .filter(
      (e) =>
        e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        !e.closest('button button'),
    )
    .map((e) => ({ e, c: e.getBoundingClientRect() }))
    .filter((x) => x.c.width > 3 && x.c.height > 3)

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]
      const b = items[j]
      if (a.n === b.n) continue
      const x = Math.min(a.r, b.r) - Math.max(a.l, b.l)
      const y = Math.min(a.b0, b.b0) - Math.max(a.t0, b.t0)
      if (x > 1.5 && y > 1.5) {
        const px = Math.max(a.l, b.l) + x / 2
        const py = Math.max(a.t0, b.t0) + y / 2
        if (py < 0 || py > innerHeight) continue
        const stack = document.elementsFromPoint(px, py)
        if (separatedByPopup(stack, a.e, b.e)) continue
        out.add(`OVER ${name(a.e)} "${a.t.slice(0, 12)}" x ${name(b.e)} "${b.t.slice(0, 12)}"`)
      }
    }
  }

  for (const a of items) {
    for (const { e, c } of boxes) {
      if (
        e.contains(a.e) ||
        a.e.contains(e) ||
        (e.tagName === 'svg' && a.e.closest('button,.qm-seg,.qm-fsel')?.contains(e))
      ) {
        continue
      }
      const x = Math.min(a.r, c.right) - Math.max(a.l, c.left)
      const y = Math.min(a.b0, c.bottom) - Math.max(a.t0, c.top)
      if (x > 2 && y > 2) {
        const px = Math.max(a.l, c.left) + x / 2
        const py = Math.max(a.t0, c.top) + y / 2
        if (py < 0 || py > innerHeight) continue
        const stack = document.elementsFromPoint(px, py)
        if (separatedByPopup(stack, a.e, e)) continue
        if (stack.includes(a.e) && stack.some((k) => k === e || e.contains(k))) {
          out.add(`BOX ${name(a.e)} "${a.t.slice(0, 12)}" x ${e.tagName} ${name(e)}`)
        }
      }
    }
  }

  // Verify desktop .qm-echo disappears in priority order (zodiac -> solar -> lunar).
  const echo = document.querySelector('.qm-echo:not(.is-empty)')
  if (echo && echo.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
    const es = getComputedStyle(echo)
    if (es.overflowY === 'hidden') {
      const ec = echo.getBoundingClientRect()
      const itemVisible = (sel) => {
        const node = echo.querySelector(sel)
        if (!node || !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null
        const r = node.getBoundingClientRect()
        return r.top < ec.bottom - 0.5 && r.bottom <= ec.bottom + 1.5 && r.right <= ec.right + 1.5
      }
      const vLunar = itemVisible('.qm-echo-lunar')
      const vSolar = itemVisible('.qm-echo-solar')
      const vZodiac = itemVisible('.qm-echo-zodiac')
      if (vZodiac === true && (vSolar === false || vLunar === false)) {
        out.add('ORDER qm-echo zodiac visible while higher-priority item hidden')
      }
      if (vSolar === true && vLunar === false) {
        out.add('ORDER qm-echo solar visible while lunar hidden')
      }
    }
  }

  // Verify signed-in TopBar avatar sits flush against the topbar's right padding edge.
  const topbar = document.querySelector('.qm-topbar')
  const tbAvatar = topbar?.querySelector('.qm-tb-avatar')
  if (topbar && tbAvatar && tbAvatar.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
    const tc = topbar.getBoundingClientRect()
    const ac = tbAvatar.getBoundingClientRect()
    const padRight = parseFloat(getComputedStyle(topbar).paddingRight) || 0
    const gap = tc.right - padRight - ac.right
    if (Math.abs(gap) > 3) {
      out.add(`ALIGN qm-tb-avatar right-gap=${Math.round(gap)}px`)
    }
  }

  if (document.documentElement.scrollWidth > innerWidth + 1) {
    out.add(`PAGE scroll-x ${document.documentElement.scrollWidth - innerWidth}`)
  }

  return [...out]
}

function buildWidths() {
  if (isCi) {
    const critical = []
    for (let w = 780; w <= 880; w += 4) critical.push(w)
    const boardDesktop = [
      560, 640, 748,
      ...critical,
      920, 1280, 1920, 2560,
    ]
    const phone = [320, 360, 390, 559]
    const otherDesktop = [560, 640, 748, 840, 1280, 1920]
    return {
      board: [...boardDesktop, ...phone],
      other: [...otherDesktop, ...phone],
    }
  }

  const boardDesktop = []
  for (let w = 560; w <= 1320; w += 4) boardDesktop.push(w)
  boardDesktop.push(1366, 1440, 1536, 1920, 2560)

  const otherDesktop = []
  for (let w = 560; w <= 1320; w += 12) otherDesktop.push(w)
  otherDesktop.push(1366, 1440, 1536, 1920, 2560)

  const phone = [320, 340, 360, 375, 390, 412, 430, 480, 540, 559]

  return {
    board: [...boardDesktop, ...phone],
    other: [...otherDesktop, ...phone],
  }
}

function sampleOfficialKeys(count) {
  const now = Date.now()
  return Array.from({ length: count }, (_, i) => ({
    id: `layout-k-${i}`,
    name:
      i === 0
        ? '这是一个名字特别特别特别长的密钥用来测试换行和截断情况是否正常显示四十个字上限'
        : `备用测试密钥 ${i}`,
    tail: i === 0 ? 'x7Qa' : `m${i}Kp`,
    created_at: now - (i + 1) * DAY_MS,
    last_used: i === 0 ? now - 30 * 60_000 : 0,
    calls: i === 0 ? 1234567 : 0,
  }))
}

async function run() {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const appUrl = `${baseUrl}/#token=${DEV_TOKEN}`

  const vite = spawn(
    process.execPath,
    [
      path.join(webDir, 'node_modules/vite/bin/vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: webDir, stdio: ['ignore', 'pipe', 'pipe'] },
  )

  const cfg = async (patch) => {
    const res = await fetch(`${baseUrl}/api/__dev/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) throw new Error(`dev config failed: ${res.status}`)
    return res.json()
  }

  let browser
  const found = new Map()
  const pageErrors = []
  let checksCount = 0

  const recordIssues = (state, envTag, w, h, issues) => {
    for (const issue of issues) {
      const key = `${state} | ${issue}`
      const hits = found.get(key) ?? []
      hits.push(`${envTag}:${w}x${h}`)
      found.set(key, hits)
    }
  }

  try {
    await waitForServer(baseUrl)
    browser = await launchBrowser()

    const { board: boardWidths, other: otherWidths } = buildWidths()
    const envSpecs = [
      { font: 'normal', scale: 1, tag: '默认1x' },
      { font: 'normal', scale: 1.5, tag: '默认1.5x' },
      { font: 'win10', scale: 1, tag: 'Win10-1x' },
      { font: 'win10', scale: 1.5, tag: 'Win10-1.5x' },
    ]

    const workers = []
    for (const spec of envSpecs) {
      const ctx = await browser.newContext({
        viewport: { width: 1100, height: 900 },
        deviceScaleFactor: spec.scale,
      })
      const page = await ctx.newPage()
      page.on('pageerror', (err) => pageErrors.push(`[${spec.tag}] ${err.message}`))
      if (nowDelayMs > 0) {
        await page.route('**/api/calendar/now', async (route) => {
          await new Promise((r) => setTimeout(r, nowDelayMs))
          await route.continue()
        })
      }
      await page.addInitScript(() => {
        if (window.location.origin === 'null') return
        window.localStorage.setItem('qmdj-theme', 'light')
        window.localStorage.setItem('qmdj-api-tab', 'official')
      })
      workers.push({ spec, ctx, page })
    }

    const openAll = async (configPatch, preparePage) => {
      await cfg({ reset: true, signed_in: true, ...configPatch })
      await Promise.all(
        workers.map(async ({ spec, page }) => {
          await page.setViewportSize({ width: 1100, height: 900 })
          await page.goto('about:blank')
          await page.goto(appUrl, { waitUntil: 'networkidle' })
          if (spec.font === 'win10') {
            await page.addStyleTag({ content: WIN10_FONT_CSS })
          }
          if (preparePage) await preparePage(page, spec)
          await page.waitForTimeout(160)
        }),
      )
    }

    const sweepAll = async (state, widths, heightFn, includeLandscape = false) => {
      const pairs = []
      for (const w of widths) {
        for (const h of heightFn(w)) pairs.push([w, h])
      }
      if (includeLandscape) pairs.push([844, 390])

      await Promise.all(
        workers.map(async ({ spec, page }) => {
          for (const [w, h] of pairs) {
            await page.setViewportSize({ width: w, height: h })
            checksCount++
            const issues = await page.evaluate(checkLayoutInPage)
            if (issues.length > 0) recordIssues(state, spec.tag, w, h, issues)
          }
          await page.setViewportSize({ width: 1100, height: 900 })
        }),
      )
    }

    const boardHeights = (w) => (w < 560 ? [640, 844] : [w + 180, 720])
    const otherHeights = (w) => (w < 560 ? [640, 844] : [640, 900])

    const startTime = Date.now()

    const waitForModeInputsFilled = async (page) => {
      await page.waitForFunction(() => {
        const inputs = [...document.querySelectorAll('.qm-segs input.qm-field-input')]
        return inputs.length === 5 && inputs.every((el) => el.value.trim().length > 0)
      })
    }

    if (!onlyOther) {
      // Three input modes x (common year & leap month) using deterministic backend paipan results.
      const boardCases = [
        { label: '平年', solar: { year: 2025, month: 12, day: 28, hour: 23, minute: 58 } },
        { label: '闰月', solar: { year: 2025, month: 8, day: 22, hour: 11, minute: 59 } },
      ]
      let activeSolar = boardCases[0].solar
      for (const { page } of workers) {
        await page.route('**/api/paipan/*', (route) =>
          route.continue({
            url: `${baseUrl}/api/paipan/solar`,
            postData: JSON.stringify(activeSolar),
          }),
        )
      }

      for (const bc of boardCases) {
        activeSolar = bc.solar
        for (const mode of ['公历', '农历', '干支']) {
          await openAll({}, async (page) => {
            await page.getByRole('tab', { name: mode, exact: true }).first().click()
            await waitForModeInputsFilled(page)
            await page.locator('.qm-go-btn').click()
            await page.waitForSelector('[data-field="ju-name"]')
          })
          await sweepAll(`排盘 ${mode} ${bc.label}`, boardWidths, boardHeights, true)
        }
      }

      for (const { page } of workers) {
        await page.unroute('**/api/paipan/*')
      }
    }

    if (!onlyBoard) {
      // 1. Uncomputed empty chart
      await openAll({})
      await sweepAll('未排盘', otherWidths, otherHeights, true)

      // 2. Official API states: empty, 5 keys + refresh increment + delete confirm, offline, unactivated
      const officialCases = [
        ['空', { keys: [] }, false],
        ['5密钥含超长名', { keys: sampleOfficialKeys(5), auto_increment: true }, false],
        ['删除确认', { keys: sampleOfficialKeys(5) }, true],
        ['断网', { error: 'network_error' }, false],
        ['未激活', { error: 'license_required' }, false],
      ]
      for (const [label, officialPatch, openDelete] of officialCases) {
        await openAll({ official: { reset: true, ...officialPatch } }, async (page) => {
          await page.getByRole('button', { name: /API 服务/ }).first().click()
          await page.waitForSelector('#qm-api-panel')
          await page.waitForTimeout(240)
          if (openDelete) {
            await page.locator('.qm-api-key-del').first().click()
            await page.waitForTimeout(80)
          }
        })
        await sweepAll(`官方API ${label}`, otherWidths, otherHeights)

        if (label === '5密钥含超长名') {
          await Promise.all(
            workers.map(async ({ page }) => {
              const callsEl = page.locator('[data-field="official-key-calls"]').first()
              const before = await callsEl.textContent()
              await page.locator('.qm-api-refresh-btn').click()
              await page.waitForFunction(
                ([sel, prev]) => {
                  const el = document.querySelector(sel)
                  return Boolean(el && el.textContent && el.textContent !== prev)
                },
                ['[data-field="official-key-calls"]', before],
                { timeout: 5000 },
              )
              await page.waitForTimeout(80)
            }),
          )
          await sweepAll('官方API 刷新后', otherWidths, otherHeights)
        }
      }

      // 3. Official API create form & newly created full key (intercept create to stay idempotent across 4 workers)
      for (const { page } of workers) {
        await page.route('**/api/official/keys', (route) => {
          if (route.request().method() !== 'POST') return route.continue()
          return route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              key: 'qmdj-sk-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmno01',
              record: {
                id: 'layout-new-1',
                name: '测试程序',
                tail: 'no01',
                created_at: Date.now(),
                last_used: 0,
                calls: 0,
              },
            }),
          })
        })
      }
      await openAll({ official: { reset: true, keys: sampleOfficialKeys(2) } }, async (page) => {
        await page.getByRole('button', { name: /API 服务/ }).first().click()
        await page.waitForSelector('#qm-api-panel')
        await page.waitForTimeout(240)
        await page.locator('.qm-api-create-btn').click()
        await page.locator('#qm-official-key-name').fill('测试程序')
      })
      await sweepAll('官方API 创建', otherWidths, otherHeights)

      await Promise.all(
        workers.map(async ({ page }) => {
          await page.locator('#qm-official-key-name').press('Enter')
          await page.waitForSelector('[data-field="official-fresh-key"]')
          await page.waitForTimeout(80)
        }),
      )
      await sweepAll('官方API 新密钥', otherWidths, otherHeights)
      for (const { page } of workers) {
        await page.unroute('**/api/official/keys')
      }

      // 4. Local API off, on, concurrency > cores warning, max 256, and legacy omit_concurrency
      const localApiCases = [
        ['关', { running: false, port: 8765, requests: 0, concurrency: 4, cores: 16 }],
        ['开', { running: true, port: 8765, requests: 42, concurrency: 4, cores: 16 }],
        ['超核心数', { running: true, port: 8765, requests: 42, concurrency: 24, cores: 16 }],
        ['极值256', { running: true, port: 8765, requests: 1280, concurrency: 256, cores: 16 }],
        ['旧后端无并发', { running: true, port: 8765, requests: 12, omit_concurrency: true }],
      ]
      for (const [label, servicePatch] of localApiCases) {
        await openAll({ service: { reset: true, ...servicePatch } }, async (page) => {
          await page.getByRole('button', { name: /API 服务/ }).first().click()
          await page.waitForSelector('#qm-api-panel')
          await page.getByRole('tab', { name: '本机 API' }).click()
          await page.waitForTimeout(240)
        })
        await sweepAll(`本机API ${label}`, otherWidths, otherHeights)
      }

      // 5. Settings page across update states (+ TopBar update notices)
      const baseUpdate = {
        current: '0.3.0',
        version: '0.10.12',
        size: 10_694_144,
        checked_at: Date.now(),
        during: '',
        message: '',
        done: 0,
      }
      const updateCases = [
        ['最新', { state: 'none' }],
        ['有新版', { state: 'available' }],
        ['下载中', { state: 'downloading', done: 5_000_000 }],
        ['可安装', { state: 'ready' }],
        [
          '失败',
          {
            state: 'error',
            during: 'download',
            message: '下载失败，请检查网络后重试。也可以打开更新说明，在浏览器里下载安装包。',
          },
        ],
      ]
      for (const [label, u] of updateCases) {
        await openAll({
          email: LONG_EMAIL,
          update: { ...baseUpdate, ...u },
          license: {
            state: 'active',
            label: '很长的激活码备注名称用来测试',
            expires_at: Date.now() + 300 * DAY_MS,
            usage: { today_seconds: 35_999, total_seconds: 35_999_999 },
          },
        })
        await sweepAll(`排盘顶栏 更新${label}`, otherWidths, otherHeights)

        await Promise.all(
          workers.map(async ({ page }) => {
            await page.getByRole('button', { name: '设置', exact: true }).first().click()
            await page.waitForTimeout(200)
          }),
        )
        await sweepAll(`设置 更新${label}`, otherWidths, otherHeights)
      }

      // 6. Owner Admin pages (Keys with full code + legacy empty code, newly created highlight, & Usage)
      await openAll({ license: { state: 'active', owner: true } }, async (page) => {
        await page.getByRole('button', { name: '管理', exact: true }).first().click()
        await page.waitForTimeout(350)
      })
      await sweepAll('管理 激活码', otherWidths, otherHeights)

      for (const { page } of workers) {
        await page.route('**/api/admin/keys', (route) => {
          if (route.request().method() !== 'POST') return route.continue()
          const fullCode = 'QMDJ-9X4M2-7K8P3-5W6V4-N2Q9R'
          return route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              key: fullCode,
              record: {
                id: 'layout-admin-new-1',
                code: fullCode,
                tail: 'N2Q9R',
                label: '新创建的长备注激活码用来测试窄窗口换行与高亮样式',
                state: 'unused',
                days: 90,
                max_devices: 3,
                email: '',
                created_at: Date.now(),
                activated_at: 0,
                expires_at: 0,
                revoked_at: 0,
                devices: [],
              },
            }),
          })
        })
      }
      await Promise.all(
        workers.map(async ({ page }) => {
          await page.locator('#qm-admin-new-label').fill('新创建的长备注激活码用来测试窄窗口换行与高亮样式')
          await page.locator('.qm-admin-create-submit').click()
          await page.waitForSelector('li[data-fresh="true"] [data-field="admin-key-code"]')
          await page.waitForTimeout(80)
        }),
      )
      await sweepAll('管理 新建高亮', otherWidths, otherHeights)
      for (const { page } of workers) {
        await page.unroute('**/api/admin/keys')
      }

      await Promise.all(
        workers.map(async ({ page }) => {
          await page.locator('[role=tab]:visible').nth(1).click()
          await page.waitForTimeout(300)
        }),
      )
      await sweepAll('管理 使用情况', otherWidths, otherHeights)

      // 7. Activation page states
      for (const st of ['missing', 'expired', 'revoked', 'stale']) {
        await openAll({
          email: LONG_EMAIL,
          license: {
            state: st,
            problem: st === 'stale' ? '太久没有联网核对，请连接网络后重试' : '',
          },
        })
        await sweepAll(`激活 ${st}`, otherWidths, otherHeights)
      }

      // 8. Login page tabs (OTP login, Password login, Register, Forgot password)
      await openAll({ signed_in: false })
      const tabCount = await workers[0].page.locator('[role=tab]:visible').count()
      for (let i = 0; i < Math.max(tabCount, 1); i++) {
        if (tabCount > 0) {
          await Promise.all(
            workers.map(async ({ page }) => {
              await page.locator('[role=tab]:visible').nth(i).click()
              await page.waitForTimeout(100)
            }),
          )
        }
        await sweepAll(`登录 页签${i + 1}`, otherWidths, otherHeights)
      }
      // Also check register & reset-password links if present
      const extraAuthViews = ['注册账号', '忘记密码']
      for (const linkText of extraAuthViews) {
        const exists = (await workers[0].page.getByRole('button', { name: linkText }).count()) > 0
        if (!exists) continue
        await openAll({ signed_in: false }, async (page) => {
          await page.getByRole('button', { name: linkText }).click()
          await page.waitForTimeout(100)
        })
        await sweepAll(`登录 ${linkText}`, otherWidths, otherHeights)
      }
    }

    for (const { ctx } of workers) {
      await ctx.close()
    }

    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1)
    console.log(
      `layout check finished (${isCi ? 'ci' : 'full'}): ${checksCount} viewport checks in ${elapsedSec}s, ${found.size} unique issue(s), ${pageErrors.length} page error(s)`,
    )

    if (pageErrors.length > 0) {
      console.error('Page errors:')
      for (const err of pageErrors) console.error(' ', err)
    }

    if (found.size > 0) {
      console.error('Layout issues detected:')
      for (const [key, hits] of [...found.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        const sample =
          hits.length <= 3
            ? hits.join(', ')
            : `${hits[0]}, ${hits[Math.floor(hits.length / 2)]}, ${hits[hits.length - 1]}`
        console.error(`  [${hits.length}x] ${key} @ ${sample}`)
      }
      process.exitCode = 1
    } else if (pageErrors.length > 0) {
      process.exitCode = 1
    }
  } finally {
    if (browser) await browser.close()
    if (!vite.killed) vite.kill()
  }
}

run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
