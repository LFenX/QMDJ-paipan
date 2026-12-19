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

/**
 * The nine palaces. show: which layers are visible; fresh: the layer placed in this step (coloured by kind);
 * order: palace -> number badge; tags: palace names to mark; note: text in the middle palace's free corner.
 */
function board(c, { label, show = [], fresh = '', kind = '', order = {}, tags = [], note = '', copy = false }) {
  const on = (layer) => show.includes(layer)
  const cls = (layer) => (fresh === layer ? `t ${kind}` : fresh ? 't old' : 't')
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
    if (on('gods') && c.gods[p]) out += text(x + 9, y + 42, c.gods[p], cls('gods'))
    if (on('stars')) out += text(x + W - 9, y + 42, c.stars[p], cls('stars'), 'end')
    if (order[p]) out += badge(x + W / 2, y + 36, order[p], kind)
    const pair = (items, px, layer, anchor) => {
      const top = items.length === 2 ? [70, 92] : [81]
      // Ring steps never take anything from the middle palace itself.
      const look = p === 5 && kind === 'zhuan' ? 't old' : cls(layer)
      items.forEach((item, i) => { out += text(px, y + top[i], item, look, anchor) })
    }
    if (on('earth')) pair(c.plate(p), x + W / 2 + 9, 'earth', 'start')
    if (on('heaven') && c.heaven[p]) {
      pair(c.heaven[p], x + W / 2 - 9, 'heaven', 'end')
      out += text(x + W / 2, y + 81, '+', 't old', 'middle')
    }
    if (on('doors') && c.doors[p]) {
      out += text(x + 9, y + H - 11, c.doors[p] + (c.zhishi === p ? '（使）' : ''), cls('doors'))
    }
    if (p === 5 && note) out += text(x + 9, y + H - 11, note, `note ${kind}`)
    out += text(x + W - 9, y + H - 11, PALACE[p], 'name', 'end')
  }
  if (copy) {
    out += `<path class="copy" d="M${W * 1.85} ${H + 64} C ${W * 1.95} ${H + 10}, ${W * 2.2} ${H - 8}, ${W * 2.6} 100" marker-end="url(#tip-copy)"/>`
  }
  return svg(label, out)
}

/** Arrows between palace centres with a number in every palace they touch. */
function route(label, stops, kind, { numbers = stops.map((_, i) => i + 1), close = false, tags = {}, loose = false } = {}) {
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
    const last = close && i === legs.length - 2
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
    dots += `<g class="stop ${kind}"><circle cx="${x}" cy="${y}" r="20"/>${text(x, y + 8, numbers[i], '', 'middle')}</g>`
  })
  return svg(label, cells + lines + labels + dots)
}

const LAYERS = ['earth', 'heaven', 'gods', 'stars', 'doors']
const spin = (clockwise) => (clockwise ? '↻ 顺时针' : '↺ 逆时针')

function zhishiRoute(c) {
  const tags = { [c.lead]: ['lead', '旬首宫，从这里起'] }
  if (c.path.length > 1) tags[c.landing] = ['zhishi', c.landing === 5 ? '落中五，改放坤二' : '值使落这里']
  if (c.landing === 5) tags[2] = ['zhishi', '值使放这里']
  return route(`值使从${PALACE[c.lead]}走 ${c.elapsed} 步到${PALACE[c.landing]}`, c.path, 'fei', {
    numbers: c.path.map((_, i) => i), tags,
  })
}

/** The figure of step 1-7 for any chart; step 8 is the finished board. */
function stage(c, step) {
  const name = `${DUN(c)}${c.ju}局${c.hour}时`
  const both = ['lead', 'target']
  const fly1 = `宫号${c.yang ? '加' : '减'} 1`
  switch (step) {
    case 1: return board(c, { label: `${name}，第一步地盘`, show: ['earth'], fresh: 'earth', kind: 'fei', order: c.earthOrder, note: fly1, copy: true })
    case 2: return board(c, { label: `${name}，第二步旬首宫和时干宫`, show: ['earth'], tags: both })
    case 3: return board(c, { label: `${name}，第三步天盘`, show: ['earth', 'heaven'], fresh: 'heaven', kind: 'zhuan', order: c.ringOrder, tags: both, note: spin(true) })
    case 4: return board(c, { label: `${name}，第四步八神`, show: ['earth', 'heaven', 'gods'], fresh: 'gods', kind: 'zhuan', order: c.godOrder, tags: both, note: spin(c.yang) })
    case 5: return board(c, { label: `${name}，第五步九星`, show: ['earth', 'heaven', 'gods', 'stars'], fresh: 'stars', kind: 'fei', order: c.starOrder, tags: both, note: '宫号加 1' })
    case 6: return zhishiRoute(c)
    case 7: return board(c, { label: `${name}，第七步八门`, show: LAYERS, fresh: 'doors', kind: 'zhuan', order: c.doorOrder, tags: ['zhishi'], note: spin(true) })
    default: return board(c, { label: `${name}，完整的盘`, show: LAYERS })
  }
}

if (typeof module !== 'undefined') module.exports = { board, route, stage, zhishiRoute, svg, text, LAYERS, spin }
