import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { OUTPUTS, packedYears, pages, render } from './build.mjs'

const require = createRequire(import.meta.url)
const E = require('./engine.js')
const { STEPS } = require('./steps.js')
const { FRAMES, framesOf } = require('./anim.js')
const { CASES } = require('./content.js')
const D = require('./draw.js')
const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const lines = (path) => read(path).trim().split('\n').map((line) => JSON.parse(line))
const boards = JSON.parse(read('golden/boards.json'))

const plain = (c) =>
  E.PALACE.slice(1).map((palace, i) => ({
    palace, god: c.gods[i + 1] ?? '', door: c.doors[i + 1] ?? '', is_zhishi: c.zhishi === i + 1,
    star: c.stars[i + 1], earth: c.plate(i + 1), heaven: c.heaven[i + 1] ?? [],
  }))

test('all 1080 boards', () => {
  assert.equal(Object.keys(boards).length, 1080)
  for (const [key, board] of Object.entries(boards)) {
    const c = E.layout(key[0] === '阳', Number(key[2]), key.slice(-2))
    assert.deepEqual(plain(c), board, key)
  }
})

test('dates lead to the right pillars and board', () => {
  const words = packedYears()
  for (const row of [...lines('golden/solar.jsonl'), ...lines('golden/leap_months.jsonl')]) {
    const c = E.chart(E.pillars(words, ...row.solar))
    const head = row.header.trim().split(/\s+/)
    assert.deepEqual(
      [c.year, c.month, c.day, c.hour, c.jieqi, E.DUN(c), c.yuan],
      [head[0].slice(0, 2), ...head.slice(1, 4).map((x) => x.slice(0, 2)), ...head.slice(4, 6), head[6].slice(0, 2)],
      row.header,
    )
    assert.equal(`${E.DUN(c)}${c.ju}局-${c.hour}`, row.board)
  }
})

test('each step in words ends where the chart does', () => {
  const plainText = (html) => html.replace(/<[^>]+>/g, '')
  for (const key of Object.keys(boards)) {
    const c = E.layout(key[0] === '阳', Number(key[2]), key.slice(-2))
    const said = (n) => STEPS[n - 1].subs.map(([, , eg]) => plainText(eg(c)))
    const pairs = (text, name) => [...text.matchAll(new RegExp(`(${E.PALACE.slice(1).join('|')})(${name})`, 'g'))].map((m) => [m[1], m[2]])
    const board = Object.fromEntries(boards[key].map((cell) => [cell.palace, cell]))
    const earth = said(3)
    assert.ok(earth[0].includes(E.PALACE[c.ju]))
    const items = pairs(earth[2], E.YIQI.slice(1).join('|'))
    assert.equal(items.length, 8, key)
    for (const [palace, item] of items) assert.ok(board[palace].earth.includes(item), `${key} ${palace} ${item}`)
    const moves = [...said(5)[1].matchAll(/(..)搬到(..)/g)]
    assert.equal(moves.length, 7, key)
    for (const [, from, to] of moves) assert.deepEqual(board[to].heaven, board[from].earth, `${key} ${from} ${to}`)
    for (const [n, field, names, count] of [[6, 'god', E.GODS, 7], [7, 'star', E.STAR_OF.slice(1), 8], [9, 'door', E.DOOR_OF.filter(Boolean), 7]]) {
      const placed = pairs(said(n).at(-1), names.join('|'))
      assert.equal(placed.length, count, `${key} step ${n}`)
      for (const [palace, name] of placed) assert.equal(board[palace][field], name, `${key} ${palace}`)
    }
    const zhishi = boards[key].find((cell) => cell.is_zhishi)
    assert.ok(said(8).at(-1).endsWith(`值使宫是${zhishi.palace}。`), key)
    assert.ok(said(9)[0].startsWith(`${zhishi.door}门放${zhishi.palace}`), key)
  }
})

/** What a picture shows, read back from where each word stands. */
function drawn(svg) {
  const cells = Object.fromEntries(E.PALACE.slice(1).map((name) => [name, { gods: '', stars: '', doors: '', earth: [], heaven: [] }]))
  const body = svg.slice(svg.indexOf('translate(0 64)'))
  const at = [...body.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]*)</g)].map(([, x, y, value]) => `${Number(x)},${Number(y)},${value}`)
  const words = { gods: E.GODS, stars: E.STAR_OF.slice(1), earth: E.YIQI, heaven: E.YIQI, doors: E.DOOR_OF.filter(Boolean).flatMap((d) => [d, `${d}（使）`]) }
  for (let p = 1; p <= 9; p++) {
    for (const layer of Object.keys(words)) {
      for (const [i, lines] of layer === 'earth' || layer === 'heaven' ? [[0, 1], [0, 2], [1, 2]] : [[0, 1]]) {
        const [x, y] = D.spot(layer, p, i, lines)
        for (const word of words[layer].filter((w) => at.includes(`${x},${y},${w}`))) {
          const cell = cells[E.PALACE[p]]
          if (Array.isArray(cell[layer])) cell[layer].push(word)
          else cell[layer] = word
        }
      }
    }
  }
  return cells
}

test('every animation says and draws what the board holds', () => {
  const palaces = E.PALACE.slice(1).join('|')
  for (const key of Object.keys(boards)) {
    const c = E.layout(key[0] === '阳', Number(key[2]), key.slice(-2))
    const board = Object.fromEntries(boards[key].map((cell) => [cell.palace, cell]))
    const says = (step) => FRAMES[step](c).map((f) => f.say.replace(/<[^>]+>/g, ''))
    const [earth, heaven, gods, stars, final] = [3, 5, 6, 7, 9].map((step) => drawn(FRAMES[step](c).at(-1).svg))
    for (const cell of boards[key]) {
      const door = cell.door + (cell.is_zhishi ? '（使）' : '')
      assert.deepEqual(final[cell.palace], { gods: cell.god, stars: cell.star, doors: door, earth: cell.earth, heaven: cell.heaven }, `${key} ${cell.palace}`)
      assert.deepEqual(earth[cell.palace].earth, cell.earth, key)
      assert.deepEqual(heaven[cell.palace].heaven, cell.heaven, key)
      assert.equal(gods[cell.palace].gods, cell.god, key)
      assert.equal(stars[cell.palace].stars, cell.star, key)
    }
    const placed = (step, name) => says(step).slice(1).flatMap((say) => [...say.matchAll(new RegExp(`(${name.join('|')})[”门]?放(?:到时干宫)?(${palaces})`, 'g'))])
    for (const [step, names, field, count] of [[3, E.YIQI, 'earth', 9], [6, E.GODS, 'god', 8], [7, E.STAR_OF.slice(1), 'star', 9], [9, E.DOOR_OF.filter(Boolean), 'door', 8]]) {
      const found = placed(step, names)
      assert.equal(found.length, count, `${key} step ${step}`)
      for (const [, name, palace] of found) assert.ok([board[palace][field]].flat().includes(name), `${key} ${palace} ${name}`)
    }
    const moves = says(5).slice(1).flatMap((say) => [...say.matchAll(/(..)的“([^”]+)”搬到(..)/g)])
    assert.ok(moves.length === 8 || (E.lodge(c.lead) === E.lodge(c.target) && !moves.length), key)
    for (const [, from, what, to] of moves) {
      assert.equal(what, board[from].earth.join('、'), key)
      assert.equal(what, board[to].heaven.join('、'), key)
    }
    const zhishi = boards[key].find((cell) => cell.is_zhishi).palace
    assert.ok(says(8).at(-1).endsWith(`${zhishi}。`), key)
    assert.equal(says(8).length, c.elapsed + 2, key)
  }
})

test('the special cases are what they claim, and hold for every board', () => {
  const words = packedYears()
  const claims = {
    旬首宫是中五: (c) => c.lead === 5, 旬首在中五: (c) => c.lead === 5, 时干宫是中五: (c) => c.target === 5, 时干在中五: (c) => c.target === 5,
    时干是甲: (c) => c.hour[0] === '甲', 停在中五: (c) => c.landing === 5 && c.lead !== 5, '值使停在中五，改用了坤二': (c) => c.landing === 5 && c.zhishi === 2,
    路过中五: (c) => c.path.slice(1, -1).includes(5) && c.landing !== 5, 中五局: (c) => c.ju === 5,
    '旬首宫和时干宫，一个是中五，一个是坤二': (c) => [c.lead, c.target].sort().join() === '2,5',
  }
  for (const list of Object.values(CASES)) {
    for (const item of list.filter((x) => x.key)) {
      assert.ok(claims[item.title](E.layout(item.key[0] === '阳', Number(item.key[1]), item.key.slice(2))), item.title)
    }
  }
  for (const key of Object.keys(boards)) {
    const c = E.layout(key[0] === '阳', Number(key[2]), key.slice(-2))
    const cells = boards[key]
    const asEarth = cells.every((cell) => cell.palace === '中五' || cell.heaven.join() === cell.earth.join())
    const starsHome = cells.every((cell, i) => cell.star === E.STAR_OF[i + 1])
    const doorsHome = cells.every((cell, i) => cell.door === (E.DOOR_OF[i + 1] || ''))
    const jia = c.hour[0] === '甲' || c.xun.at(-1) === c.hour[0]
    assert.equal(asEarth, jia || claims['旬首宫和时干宫，一个是中五，一个是坤二'](c), key)
    assert.equal(starsHome, jia, key)
    if (c.hour[0] === '甲') assert.ok(doorsHome, key)
    const palaceOf = (field, name) => cells.find((cell) => cell[field] === name).palace
    if (c.target === 5) assert.deepEqual([palaceOf('god', '值符'), palaceOf('star', c.star)], ['坤二', '中五'], key)
    if (c.lead === 5) assert.deepEqual([c.star, cells.find((cell) => cell.is_zhishi).door], ['天禽', '死'], key)
  }
  // The minute a term begins changes the chart and leaves the 元 alone.
  const at = Date.UTC(2025, 5, 21, 10, 42)
  assert.match(framesOf(words, { step: '2', scene: 'border', at }).map((f) => f.say).join(''), /10:41.*芒种.*下元.*阳遁离九局.*10:42.*夏至.*下元.*阴遁乾六局/)
})

test('the tables equal the reference rules', () => {
  const rules = read('docs/reference/SpaDigiX_1.0.7_排盘规则_精校版.md')
  const rows = Object.fromEntries([...rules.matchAll(/^\| *(..) *\| *(..) *\| *(..) *\| *(..) *\|/gm)].map((m) => [m[1], m.slice(2)]))
  for (const term of E.TERMS) assert.deepEqual(E.JU[term].map((n) => E.PALACE[n]), rows[term], term)
  E.YUAN.forEach((yuan, i) => {
    const list = rules.slice(rules.indexOf(`**${yuan}日`)).split('```')[1]
    const days = E.GANZHI.filter((name) => list.includes(name))
    assert.deepEqual(days, E.GANZHI.filter((_, k) => Math.floor(k / 5) % 3 === i), yuan)
  })
})

test('a chart type is written 离九局, never with a digit', () => {
  const visible = render().replace(/<script[\s\S]*?<\/script>/g, '')
  assert.deepEqual(visible.match(/[0-9] ?局/g), null)
  const spoken = Object.keys(boards).slice(0, 60).flatMap((key) => FRAMES.slice(3).flatMap((make) => make(E.layout(true, Number(key[2]), key.slice(-2))).map((f) => f.say + f.svg)))
  assert.ok(!spoken.some((text) => /[0-9] ?局/.test(text)))
})

test('every part says itself in one sentence and every link leads somewhere', () => {
  const html = render()
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(pages.filter((page) => page.n).length, STEPS.length)
  for (const page of pages) assert.ok(page.one.endsWith('。') && page.one.match(/。/g).length <= 2, page.id)
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), id)
})

test('the published pages are up to date', () => {
  for (const path of OUTPUTS) assert.equal(read(path), render(), path)
})
