import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { packedYears, pages, render } from './build.mjs'

const require = createRequire(import.meta.url)
const E = require('./engine.js')
const { STEPS } = require('./steps.js')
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

test('every part says itself in one sentence and every link leads somewhere', () => {
  const parts = pages.flatMap((page) => [page, ...(page.parts ?? [])])
  const ids = parts.map((part) => part.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(parts.filter((part) => part.n).length, STEPS.length)
  for (const part of parts) assert.ok(part.one.endsWith('。') && part.one.match(/。/g).length <= 2, part.id)
  for (const [, id] of render().matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), id)
})

test('the published page is up to date', () => {
  assert.equal(read('docs/排盘规则图解.html'), render())
})
