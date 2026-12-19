import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { packedYears, render } from './build.mjs'

const E = createRequire(import.meta.url)('./engine.js')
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
    const c = E.chart(E.pillars(words, ...row.solar.slice(0, 4)))
    const head = row.header.trim().split(/\s+/)
    assert.deepEqual(
      [c.year, c.month, c.day, c.hour, c.jieqi, E.DUN(c), c.yuan],
      [head[0].slice(0, 2), ...head.slice(1, 4).map((x) => x.slice(0, 2)), ...head.slice(4, 6), head[6].slice(0, 2)],
      row.header,
    )
    assert.equal(`${E.DUN(c)}${c.ju}局-${c.hour}`, row.board)
  }
})

test('the published page is up to date', () => {
  assert.equal(read('docs/排盘规则图解.html'), render())
})
