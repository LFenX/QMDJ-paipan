import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PaipanChart } from '../api/types'
import { PaipanBoard } from './PaipanBoard'

interface GoldenPalace {
  palace: string
  god: string
  door: string
  is_zhishi: boolean
  star: string
  earth: string[]
  heaven: string[]
}

/*
 * 24 board_keys from golden/boards.json covering every mandatory special category
 * (at least 4 per category, exceeding the minimum of 2 each in docs/lanes/ui.md):
 * - 旬首在中五: 阳遁1局-甲辰, 阳遁1局-乙巳, 阴遁5局-甲子, 阴遁5局-乙丑
 * - 时干在中五 (zhifu.palace === 中五): 阳遁1局-壬申, 阳遁1局-壬午, 阴遁5局-戊戌, 阴遁2局-丙寅
 * - 值使落中五 (寄坤二): 阳遁1局-戊辰, 阳遁1局-丁丑, 阴遁3局-丙戌, 阴遁7局-丁未
 * - 六甲时: 阳遁1局-甲子, 阳遁3局-甲申, 阴遁5局-甲午, 阴遁9局-甲寅
 * - 普通阳遁与阴遁: 8 additional cases across different palaces
 */
const SELECTED_BOARD_KEYS = [
  // 旬首在中五
  '阳遁1局-甲辰',
  '阳遁1局-乙巳',
  '阴遁5局-甲子',
  '阴遁5局-乙丑',
  // 时干在中五
  '阳遁1局-壬申',
  '阳遁1局-壬午',
  '阴遁5局-戊戌',
  '阴遁2局-丙寅',
  // 值使落中五（寄坤二）
  '阳遁1局-戊辰',
  '阳遁1局-丁丑',
  '阴遁3局-丙戌',
  '阴遁7局-丁未',
  // 六甲时
  '阳遁1局-甲子',
  '阳遁3局-甲申',
  '阴遁5局-甲午',
  '阴遁9局-甲寅',
  // 普通格局
  '阴遁5局-丙申',
  '阳遁2局-庚午',
  '阳遁6局-丁卯',
  '阳遁8局-辛未',
  '阴遁1局-癸亥',
  '阴遁4局-己巳',
  '阴遁8局-乙酉',
  '阳遁9局-壬子',
] as const

const EXPECTED_GRID_ORDER = ['巽四', '离九', '坤二', '震三', '中五', '兑七', '艮八', '坎一', '乾六']

function loadGoldenCharts(): {
  golden: Record<string, GoldenPalace[]>
  charts: Record<string, PaipanChart>
  stats: { xun5: number; hour5: number; zhishi5: number; liujia: number }
} {
  const repoRoot = resolve(import.meta.dirname, '../../../..')
  const golden = JSON.parse(
    readFileSync(resolve(repoRoot, 'golden/boards.json'), 'utf-8'),
  ) as Record<string, GoldenPalace[]>

  const pyCode = [
    'import json, sys',
    'sys.stdout.reconfigure(encoding="utf-8")',
    'sys.path.insert(0, sys.argv[1])',
    'import qmdj_paipan as q',
    'keys = json.loads(sys.argv[2])',
    'term_day = {}',
    'for term, ju_str in q.JU.items():',
    '    dun = "阳遁" if q.TERMS.index(term) < 11 or q.TERMS.index(term) == 23 else "阴遁"',
    '    for yi, ch in enumerate(ju_str):',
    '        ju = int(ch)',
    '        if (dun, ju) not in term_day:',
    '            term_day[(dun, ju)] = (term, q.GANZHI[yi * 5])',
    'charts = {}',
    'stats = {"xun5": 0, "hour5": 0, "zhishi5": 0, "liujia": 0}',
    'for key in keys:',
    '    dun_ju, hour_gz = key.split("-")',
    '    dun, ju = dun_ju[:2], int(dun_ju[2])',
    '    term, day_gz = term_day[(dun, ju)]',
    '    c = q.paipan_ganzhi("甲子", "丙寅", day_gz, hour_gz, term)',
    '    assert c["board_key"] == key',
    '    charts[key] = c',
    '    xun_idx = next(i for i, p in enumerate(c["palaces"]) if p["earth"][0] == c["xunshou"])',
    '    step = q.GANZHI.index(hour_gz) % 10',
    '    raw = (xun_idx + step) % 9 if dun == "阳遁" else (xun_idx - step) % 9',
    '    if c["palaces"][4]["earth"][0] == c["xunshou"]: stats["xun5"] += 1',
    '    if c["zhifu"]["palace"] == "中五": stats["hour5"] += 1',
    '    if raw == 4: stats["zhishi5"] += 1',
    '    if hour_gz.startswith("甲"): stats["liujia"] += 1',
    'print(json.dumps({"charts": charts, "stats": stats}, ensure_ascii=False))',
  ].join('\n')

  const output = execFileSync(
    process.env.PYTHON || 'python',
    ['-c', pyCode, resolve(repoRoot, 'python'), JSON.stringify(SELECTED_BOARD_KEYS)],
    { encoding: 'utf-8' },
  )
  const parsed = JSON.parse(output) as {
    charts: Record<string, PaipanChart>
    stats: { xun5: number; hour5: number; zhishi5: number; liujia: number }
  }
  return { golden, charts: parsed.charts, stats: parsed.stats }
}

describe('PaipanBoard golden/boards.json cell-by-cell verification', () => {
  const { golden, charts, stats } = loadGoldenCharts()

  it('includes at least 20 board_keys with >= 2 in each required special pattern', () => {
    expect(SELECTED_BOARD_KEYS.length).toBeGreaterThanOrEqual(20)
    expect(stats.xun5).toBeGreaterThanOrEqual(2)
    expect(stats.hour5).toBeGreaterThanOrEqual(2)
    expect(stats.zhishi5).toBeGreaterThanOrEqual(2)
    expect(stats.liujia).toBeGreaterThanOrEqual(2)
  })

  it.each(SELECTED_BOARD_KEYS)('renders every single palace cell matching golden/boards.json for %s', (boardKey) => {
    const chart = charts[boardKey]
    const expectedPalaces = golden[boardKey]
    expect(chart).toBeDefined()
    expect(expectedPalaces).toBeDefined()

    const { container } = render(<PaipanBoard chart={chart} stale={false} />)
    expect(container.querySelector('[data-field="ju-name"]')?.textContent).toBe(
      `${chart.dun}${chart.ju.palace}局`,
    )
    expect(container.textContent).not.toContain(chart.board_key)
    expect(container.textContent).not.toContain(chart.header)
    const cells = Array.from(container.querySelectorAll<HTMLElement>('.qm-palace'))
    expect(cells).toHaveLength(9)
    expect(cells.map((el) => el.dataset.palace)).toEqual(EXPECTED_GRID_ORDER)

    const expectedByName = new Map(expectedPalaces.map((p) => [p.palace, p]))

    let zhifuCount = 0
    let zhishiCount = 0

    for (const cell of cells) {
      const palaceName = cell.dataset.palace!
      const expected = expectedByName.get(palaceName)!
      expect(expected).toBeDefined()

      const starText = cell.querySelector('[data-field="star"] .qm-star-text')?.textContent
      expect(starText).toBe(expected.star)

      const zhifuBadge = cell.querySelector('.qm-role-badge.is-zhifu')
      if (palaceName === chart.zhifu.palace) {
        expect(zhifuBadge).not.toBeNull()
        zhifuCount += 1
      } else {
        expect(zhifuBadge).toBeNull()
      }

      const earthLines = Array.from(cell.querySelectorAll('[data-field="earth"] .qm-stem-line')).map(
        (el) => el.textContent,
      )
      expect(earthLines).toEqual(expected.earth)

      if (palaceName === '中五') {
        expect(cell.querySelector('[data-field="god"]')).toBeNull()
        expect(cell.querySelector('[data-field="door"]')).toBeNull()
        expect(cell.querySelector('[data-field="heaven"]')).toBeNull()
        expect(cell.querySelector('.qm-stem-plus')).toBeNull()
        expect(cell.textContent).not.toContain('无')
      } else {
        expect(cell.querySelector('[data-field="god"]')?.textContent).toBe(expected.god)
        expect(cell.querySelector('[data-field="door"] .qm-door-text')?.textContent).toBe(expected.door)

        const zhishiBadge = cell.querySelector('.qm-role-badge.is-zhishi')
        if (expected.is_zhishi) {
          expect(zhishiBadge?.textContent).toBe('使')
          zhishiCount += 1
        } else {
          expect(zhishiBadge).toBeNull()
        }

        const heavenLines = Array.from(
          cell.querySelectorAll('[data-field="heaven"] .qm-stem-line'),
        ).map((el) => el.textContent)
        expect(heavenLines).toEqual(expected.heaven)

        // Verify left-to-right order inside stems row: heaven, "+", earth
        const stemChildren = Array.from(cell.querySelector('.qm-palace-stems')!.children)
        expect(stemChildren).toHaveLength(3)
        expect(stemChildren[0].getAttribute('data-field')).toBe('heaven')
        expect(stemChildren[1].textContent).toBe('+')
        expect(stemChildren[2].getAttribute('data-field')).toBe('earth')
      }
    }

    expect(zhifuCount).toBe(1)
    expect(zhishiCount).toBe(1)

    cleanup()
  })
})
