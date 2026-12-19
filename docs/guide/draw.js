// SVG figures of the guide. Used by build.mjs for the printed figures and by the page for the try-it section.
const W = 150
const H = 138
const cellOf = (palace) => {
  const at = GRID.indexOf(palace)
  return [(at % 3) * W, Math.floor(at / 3) * H]
}
const svg = (label, body, w = 3 * W, h = 3 * H) =>
  `<svg class="board" viewBox="-2 -2 ${w + 4} ${h + 4}" role="img" aria-label="${label}">${body}</svg>`
const text = (x, y, value, cls = '', anchor = 'start') =>
  `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${value}</text>`
const badge = (x, y, value, kind) =>
  `<g class="badge ${kind}"><circle cx="${x}" cy="${y}" r="10.5"/>${text(x, y + 4.5, value, '', 'middle')}</g>`

const TAGS = { lead: '旬首宫', target: '时干宫', zhishi: '值使宫' }

/** Where one item is written: x, y and anchor. A palace holding two lines spreads them around the middle. */
function spot(layer, p, i = 0, lines = 1) {
  const [x, y] = cellOf(p)
  const row = lines === 2 ? [70, 92][i] : 81
  return {
    gods: [x + 9, y + 42, 'start'], stars: [x + W - 9, y + 42, 'end'], doors: [x + 9, y + H - 11, 'start'],
    earth: [x + W / 2 + 9, y + row, 'start'], heaven: [x + W / 2 - 9, y + row, 'end'],
  }[layer]
}

/**
 * The nine palaces. show: which layers are visible; fresh: the layer placed in this step (coloured by kind);
 * order: palace -> number badge; tags: palace names to mark; note: text in the middle palace's free corner.
 * For the animation: hot outlines palaces, look(layer, palace, line) overrides a class, fly(layer, palace, line)
 * says how far away an item starts. Items missing from c are left out.
 */
function boardBody(c, { show = [], fresh = '', kind = '', order = {}, tags = [], note = '', hot = [], look = () => '', fly: from = () => null }) {
  const on = (layer) => show.includes(layer)
  const cls = (layer) => (fresh === layer ? `t ${kind}` : fresh ? 't old' : `t l-${layer}`)
  const put = (layer, p, value, base = cls(layer), i = 0, lines = 1) => {
    const [x, y, anchor] = spot(layer, p, i, lines)
    const item = text(x, y, value, look(layer, p, i) || base, anchor)
    const away = from(layer, p, i, lines)
    return away ? `<g data-fly="${away.map((n) => n.toFixed(1)).join(' ')}">${item}</g>` : item
  }
  let out = ''
  for (const p of GRID) {
    const [x, y] = cellOf(p)
    const mine = tags.filter((tag) => c[tag] === p)
    out += `<rect x="${x}" y="${y}" width="${W}" height="${H}" class="cell ${mine[0] ?? ''}"/>`
    mine.forEach((tag, i) => {
      const w = W / mine.length
      out += `<rect x="${x + i * w}" y="${y}" width="${w}" height="20" class="strip ${tag}"/>` +
        text(x + (i + 0.5) * w, y + 14.5, TAGS[tag], `tag ${tag}`, 'middle')
    })
    if (hot.includes(p)) out += `<rect x="${x + 2.5}" y="${y + 2.5}" width="${W - 5}" height="${H - 5}" rx="3" class="hot"/>`
    if (on('gods') && c.gods[p]) out += put('gods', p, c.gods[p])
    if (on('stars') && c.stars[p]) out += put('stars', p, c.stars[p])
    if (order[p]) out += badge(x + W / 2, y + 36, order[p], kind)
    const pair = (items, layer) => {
      // Ring steps never take anything from the middle palace itself.
      const base = p === 5 && kind === 'zhuan' ? 't old' : cls(layer)
      items.forEach((item, i) => { out += put(layer, p, item, base, i, items.length) })
    }
    if (on('earth')) pair(c.plate(p), 'earth')
    if (on('heaven') && c.heaven[p]) {
      pair(c.heaven[p], 'heaven')
      out += text(x + W / 2, y + 81, '+', 't old', 'middle')
    }
    if (on('doors') && c.doors[p]) out += put('doors', p, c.doors[p] + (c.zhishi === p ? '（使）' : ''))
    if (p === 5 && note) out += text(x + 9, y + H - 11, note, `note ${kind}`)
    out += text(x + W - 9, y + H - 11, PALACE[p], 'name', 'end')
  }
  return out
}
const board = (c, options) => svg(options.label, boardBody(c, options))

/** Arrows between palace centres with a number in every palace they touch. */
function routeBody(stops, kind, { numbers = stops.map((_, i) => i + 1), close = false, tags = {}, loose = false, hop = false, lodged = false } = {}) {
  let cells = ''
  let labels = ''
  let lines = ''
  let dots = ''
  const centre = (p) => { const [x, y] = cellOf(p); return [x + W / 2, y + H / 2] }
  for (const p of GRID) {
    const [x, y] = cellOf(p)
    cells += `<rect x="${x}" y="${y}" width="${W}" height="${H}" class="cell ${loose && p === 5 ? 'off' : ''} ${tags[p]?.[0] ?? ''}"/>`
    labels += text(x + W - 9, y + H - 11, PALACE[p], 'name halo', 'end')
    if (tags[p]) {
      labels += `<rect x="${x}" y="${y}" width="${W}" height="20" class="strip ${tags[p][0]}"/>` +
        text(x + W / 2, y + 14.5, tags[p][1], `tag ${tags[p][0]}`, 'middle')
    }
    if (loose && p === 5) cells += text(x + W / 2, y + H / 2 + 5, '不参与', 'name', 'middle')
  }
  const legs = close ? [...stops, stops[0]] : stops
  legs.slice(1).forEach((p, i) => {
    const [x1, y1] = centre(legs[i])
    const [x2, y2] = centre(p)
    const length = Math.hypot(x2 - x1, y2 - y1)
    const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length]
    const last = (close || lodged) && i === legs.length - 2
    if (legs[i] + p === 10 && p !== 5) {
      // Between palaces 1 and 9 a straight arrow would run through the middle palace and look like a stop there.
      const side = y2 < y1 ? 1 : -1
      lines += `<path d="M${x1 + side * 17} ${y1 - side * 13} Q ${x1 + side * 92} ${(y1 + y2) / 2} ${x2 + side * 20} ${y2 + side * 19}" class="leg ${kind} ${last ? 'back' : ''}" marker-end="url(#tip-${kind})"/>`
      return
    }
    lines += `<line x1="${(x1 + ux * 21).toFixed(1)}" y1="${(y1 + uy * 21).toFixed(1)}" x2="${(x2 - ux * 27).toFixed(1)}" y2="${(y2 - uy * 27).toFixed(1)}" class="leg ${kind} ${last ? 'back' : ''}" marker-end="url(#tip-${kind})"/>`
  })
  stops.forEach((p, i) => {
    const [x, y] = centre(p)
    const dot = `<g class="stop ${kind}"><circle cx="${x}" cy="${y}" r="20"/>${text(x, y + 8, numbers[i], '', 'middle')}</g>`
    const [px, py] = hop && i && i === stops.length - 1 ? centre(stops[i - 1]) : [x, y]
    dots += px === x && py === y ? dot : `<g data-fly="${px - x} ${py - y}">${dot}</g>`
  })
  return cells + lines + labels + dots
}
const route = (label, stops, kind, options) => svg(label, routeBody(stops, kind, options))

const LAYERS = ['earth', 'heaven', 'gods', 'stars', 'doors']
const spin = (clockwise) => (clockwise ? '↻ 顺时针' : '↺ 逆时针')

const clock = (minutes) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
const moment = (t) => `${t.month}月${t.day}日 ${clock(t.clock)}`

/** The finished board. */
const fullBoard = (c) => board(c, { label: `${juName(c)}${c.hour}时，完整的盘`, show: LAYERS })

if (typeof module !== 'undefined') module.exports = { W, H, cellOf, spot, boardBody, board, routeBody, route, fullBoard, clock, moment, svg, text, LAYERS, spin }
