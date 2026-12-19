// The animations. Every frame is computed from the chart, so the pictures follow the same rules as the board;
// test.mjs checks that each animation ends on the board in golden/. An element with data-fly starts that far
// from its place and moves there, one with data-pop fades in.
const FRAME_W = 450
const STRIP = 64 // room above the board for the items waiting to be placed
const FRAME_H = 3 * H + STRIP

const pop = (body) => `<g data-pop="">${body}</g>`
const frame = (say, body) => ({ say, svg: svg(say.replace(/<[^>]+>/g, ''), body, FRAME_W, FRAME_H) })
const withStrip = (strip, body) => `${strip}<g transform="translate(0 ${STRIP})">${body}</g>`

/** The row of items above the board. done: how many are already placed; the next one is the one moving now. */
function strip(title, items, { done = 0, now = -1, kind = '' } = {}) {
  const w = FRAME_W / items.length
  return text(0, 13, title, 'small') + items.map((item, i) =>
    `<rect x="${(i * w + 1.5).toFixed(1)}" y="21" width="${(w - 3).toFixed(1)}" height="30" rx="5" class="chip ${kind} ${i === now ? 'now' : i < done ? 'gone' : ''}"/>` +
    text(((i + 0.5) * w).toFixed(1), 41, item, `chip-t ${i === now ? 'now' : i < done ? 'gone' : ''}`, 'middle')).join('')
}
/** How far the item at [layer, palace, line] is from chip i of n, from its own place. */
function fromChip(i, n, value, place) {
  const [x, y, anchor] = place
  const half = value.length * 17 / 2
  return [(i + 0.5) * FRAME_W / n - (anchor === 'start' ? x + half : x - half), 36 - STRIP - (y - 6)]
}
const pick = (object, keys) => Object.fromEntries(keys.filter((k) => object[k] !== undefined).map((k) => [k, object[k]]))
const numbered = (palaces) => Object.fromEntries(palaces.map((p, i) => [p, i + 1]))

const TURNING = (yes) => (yes ? '顺时针' : '逆时针')

function framesTime(c) {
  const [left, right] = [6, 444]
  const end = c.until ? c.until.at : c.now.at
  const x = left + ((c.now.at - c.since.at) / Math.max(end - c.since.at, 1)) * (right - left)
  const side = x < 110 ? 'start' : x > 330 ? 'end' : 'middle'
  const at = BRANCHES.indexOf(c.hour[1])
  const day = STEMS.indexOf(c.day[0])
  const hourX = (c.now.clock / 1440) * FRAME_W
  const pair = (i) => STEMS[(day * 2 + i) % 10] + BRANCHES[i]
  const draw = (n) => {
    const card = (i, name, value, done) => `<rect x="${i * 152 + 1}" y="404" width="144" height="66" rx="8" class="cell ${done ? 'target' : ''}"/>` +
      text(i * 152 + 73, 425, name, 'small', 'middle') + (done ? (n === done ? pop(text(i * 152 + 73, 455, value, 'big', 'middle')) : text(i * 152 + 73, 455, value, 'big', 'middle')) : '')
    const pointer = `<path d="M${x - 8} 24h16l-8 20z" class="pointer"/>`
    let out = text(x, 15, `要排的时间 ${moment(c.now)}`, 'strong', side) +
      (n === 1 ? `<g data-fly="${(left - x).toFixed(1)} 0">${pointer}</g>` : pointer) +
      `<rect x="${left}" y="50" width="${right - left}" height="38" class="cell ${n ? 'target' : ''}"/>` +
      text(225, 75, n ? `这一段都是${c.jieqi}` : '落在哪两个交节时刻之间？', 't', 'middle') +
      text(left, 108, `${c.since.name} ${moment(c.since)}`, 'small') +
      (c.until ? text(right, 108, `${c.until.name} ${moment(c.until)}`, 'small', 'end') : '')
    out += text(0, 152, '一天十二个时辰，每个时辰两小时', 'small')
    for (let i = 0; i < 13; i++) {
      const from = i ? i * 2 - 1 : 0
      const to = Math.min(i * 2 + 1, 24)
      const mine = n >= 3 && c.now.clock >= from * 60 && c.now.clock < to * 60
      out += `<rect x="${from * 18.75}" y="184" width="${(to - from) * 18.75}" height="34" class="cell ${mine ? 'lead' : ''}"/>` +
        text((from + to) * 9.375, 207, BRANCHES[i % 12], mine ? 'strong' : 't', 'middle')
    }
    out += [1, 5, 9, 13, 17, 21].map((h) => text(h * 18.75, 236, `${h}:00`, 'small', 'middle')).join('')
    if (n >= 3) out += (n === 3 ? pop : String)(`<path d="M${hourX - 7} 162h14l-7 18z" class="pointer"/>`) + text(hourX + (hourX > 225 ? -12 : 12), 176, clock(c.now.clock), 'strong', hourX > 225 ? 'end' : 'start')
    out += text(0, 288, n >= 4 ? `${c.day[0]}日的十二个时辰，查时柱表` : '时柱表', 'small')
    for (let i = 0; i < 12; i++) {
      const mine = n >= 4 && i === at
      out += `<rect x="${i * 37.5}" y="300" width="37.5" height="36" class="cell ${mine ? 'lead' : ''}"/>` +
        (n >= 4 ? text(i * 37.5 + 18.75, 323, pair(i), mine ? 'strong' : 'small', 'middle') : text(i * 37.5 + 18.75, 323, BRANCHES[i], 'small', 'middle'))
    }
    return out + text(0, 390, '第 1 步要得到的三样东西', 'small') +
      card(0, '节气', c.jieqi, n >= 1 && 1) + card(1, '日柱', c.day, n >= 2 && 2) + card(2, '时柱', c.hour, n >= 4 && 4)
  }
  const late = c.now.clock >= 23 * 60
  return [
    `要排的时间是 ${moment(c.now)}。先看它落在哪两个交节时刻之间。`,
    `${c.since.name}在 ${moment(c.since)} 交节，已经过了。所以节气是<b>${c.jieqi}</b>。`,
    `查万年历，${c.now.month}月${c.now.day}日是${c.day}日。日柱是<b>${c.day}</b>${late ? '，23:00 以后也不换' : ''}。`,
    `${clock(c.now.clock)} 落在${c.hour[1]}时这一段，所以是<b>${c.hour[1]}时</b>。`,
    `日柱第一个字是${c.day[0]}。${c.day[0]}日的${c.hour[1]}时是${c.hour}，所以时柱是<b>${c.hour}</b>。`,
  ].map((say, n) => frame(say, draw(n)))
}

function framesJu(c) {
  const index = GANZHI.indexOf(c.day)
  const group = Math.floor(index / 5)
  const column = YUAN.indexOf(c.yuan)
  const start = TERMS.indexOf('夏至')
  const halves = [[TERMS[23], ...TERMS.slice(0, start)], TERMS.slice(start, 23)]
  const draw = (n) => {
    let out = text(0, 13, '六十甲子，每五个一组', 'small') +
      YUAN.map((name, i) => `<rect x="${250 + i * 68}" y="2" width="13" height="13" rx="3" class="cell y${i}"/>${text(267 + i * 68, 13, name, 'small')}`).join('')
    GANZHI.forEach((name, i) => {
      const [x, y] = [(i % 10) * 45, 22 + Math.floor(i / 10) * 24]
      out += `<rect x="${x}" y="${y}" width="45" height="24" class="cell y${Math.floor(i / 5) % 3}"/>` + text(x + 22.5, y + 17, name, i === index ? 'strong' : 'small', 'middle')
    })
    const [gx, gy] = [(group % 2) * 225, 22 + Math.floor(group / 2) * 24]
    out += `<rect x="${(index % 10) * 45 + 1.5}" y="${gy + 1.5}" width="42" height="21" class="hot"/>`
    if (n >= 1) out += (n === 1 ? pop : String)(`<rect x="${gx}" y="${gy}" width="225" height="24" class="ringed"/>`)
    halves.forEach((terms, half) => {
      const y = 190 + half * 54
      const mine = n >= 2 && c.yang === !half
      out += text(0, y, half ? '夏至到大雪：阴遁' : '冬至到芒种：阳遁', mine ? 'strong' : 'small')
      terms.forEach((name, i) => {
        out += `<rect x="${i * 37.5}" y="${y + 7}" width="37.5" height="26" class="cell ${mine ? 'target' : ''}"/>` + text(i * 37.5 + 18.75, y + 25, name, n >= 2 && name === c.jieqi ? 'strong' : 'small', 'middle')
        if (n >= 2 && name === c.jieqi) out += `<rect x="${i * 37.5 + 1.5}" y="${y + 8.5}" width="34.5" height="23" class="hot"/>`
      })
    })
    out += text(0, 300, `定局表里${c.jieqi}那一行`, n >= 3 ? 'strong' : 'small') + YUAN.map((name, i) => {
      const mine = n >= 3 && i === column
      return `<rect x="${i * 150}" y="310" width="150" height="54" class="cell ${mine ? 'lead' : ''}"/>` + text(i * 150 + 75, 329, name, 'small', 'middle') +
        (n >= 3 ? text(i * 150 + 75, 354, `${PALACE[JU[c.jieqi][i]]}局`, mine ? 'strong' : 't old', 'middle') : '')
    }).join('')
    out += `<rect x="1" y="392" width="448" height="78" rx="8" class="cell ${n >= 4 ? 'zhishi' : ''}"/>`
    out += n >= 4 ? pop(text(225, 440, juName(c), 'big', 'middle')) : text(225, 437, [n >= 1 ? c.yuan : '', n >= 2 ? DUN(c) : '', n >= 3 ? `${PALACE[c.ju]}局` : ''].filter(Boolean).join('　') || '第 2 步的结果', n ? 't' : 'small', 'middle')
    return out
  }
  return [
    `在六十甲子里找到日柱<b>${c.day}</b>。`,
    `每五个是一组，同组同色。${c.day}所在的这一组是<b>${c.yuan}</b>。`,
    `${c.jieqi}在${c.yang ? '冬至到芒种' : '夏至到大雪'}这一段里，所以是<b>${DUN(c)}</b>。`,
    `定局表里，${c.jieqi}那一行、${c.yuan}那一列，写的是<b>${PALACE[c.ju]}局</b>。`,
    `合起来就是<b>${juName(c)}</b>。下一步从${PALACE[c.ju]}起排地盘。`,
  ].map((say, n) => frame(say, draw(n)))
}

/** Items waiting above the board drop into it one by one. before: the board's layers already there. */
function dropIn(c, { layer, title, items, palaces, kind, first, each, show, tags, note, start }) {
  const n = items.length
  const build = (count) => {
    const now = palaces[count - 1]
    const placed = palaces.slice(0, count)
    const state = layer === 'earth' ? { ...c, plate: (p) => (placed.includes(p) ? [c.earth[p]] : []) } : { ...c, [layer]: pick(c[layer], placed) }
    return withStrip(strip(title, items, { done: count, now: count - 1, kind }), boardBody(state, {
      show, fresh: layer, kind, order: numbered(placed), tags, note, hot: [count ? now : start],
      fly: (where, p) => (where === layer && p === now ? fromChip(count - 1, n, items[count - 1], spot(layer, p)) : null),
    }))
  }
  return [frame(first, build(0)), ...items.map((item, i) => frame(each(item, i), build(i + 1)))]
}

function framesEarth(c) {
  const step = c.yang ? 1 : -1
  const palaces = YIQI.map((_, i) => fly(c.ju, step * i))
  const unit = c.yang ? '加 1' : '减 1'
  const frames = dropIn(c, {
    layer: 'earth', title: '地盘九项，按这个次序放', items: YIQI, palaces, kind: 'fei', show: ['earth'], start: c.ju, note: `宫号${unit}`,
    first: `${juName(c)}，从<b>${PALACE[c.ju]}</b>起。${DUN(c)}，所以每放一项，宫号${unit}。`,
    each: (item, i) => {
      if (!i) return `“${item}”放<b>${PALACE[palaces[0]]}</b>。`
      const before = palaces[i - 1]
      const around = before === (c.yang ? 9 : 1)
      return `${around ? `${c.yang ? '9 号后面接 1 号' : '1 号后面接 9 号'}，` : `${before} ${c.yang ? '加' : '减'} 1 是 ${palaces[i]}，`}“${item}”放<b>${PALACE[palaces[i]]}</b>。`
    },
  })
  const [fx, fy] = spot('earth', 5)
  frames.push(frame(`最后把中五的“${c.earth[5]}”<b>抄一份</b>到坤二，写在下面一行。中五原来的留着。`,
    withStrip(strip('地盘九项，按这个次序放', YIQI, { done: 9, kind: 'fei' }), boardBody(c, {
      show: ['earth'], fresh: 'earth', kind: 'fei', order: c.earthOrder, hot: [5, 2],
      fly: (layer, p, i) => { const [x, y] = spot('earth', 2, 1, 2); return p === 2 && i === 1 ? [fx - x, fy - y] : null },
    }))))
  return frames
}

function framesFind(c) {
  const head = Math.floor(GANZHI.indexOf(c.hour) / 10) * 10
  const xun = GANZHI.slice(head, head + 10)
  const jia = c.hour[0] === '甲'
  const body = (n) => withStrip(
    strip(`${c.xunName}这一旬的十个干支，第一个是旬首`, xun, { now: n ? 0 : c.elapsed, kind: 'plain' }),
    boardBody(c, {
      show: ['earth'], tags: ['lead', 'target'].slice(0, n), hot: n === 1 ? [c.lead] : n === 2 ? [c.target] : [],
      // The copy in 坤二 never counts, so only the palace's own line is marked.
      look: (layer, p, i) => (i === 0 && ((n === 1 && p === c.lead) || (n === 2 && p === c.target)) ? 't found' : 't old'),
      fly: (layer, p, i) => (n === 1 && p === c.lead && i === 0 ? fromChip(0, 10, c.xun, spot('earth', p, 0, c.plate(p).length)) : null),
    }))
  return [
    frame(`时柱是${c.hour}，它在${c.xunName}这一旬。`, body(0)),
    frame(`这一旬的第一个是${c.xunName}，地盘上写作“${c.xun}”，在${PALACE[c.lead]}。旬首宫是<b>${PALACE[c.lead]}</b>。`, body(1)),
    frame(jia ? `时干是甲。甲藏在旬首里，所以时干宫就是旬首宫，也是<b>${PALACE[c.target]}</b>。`
      : `时干是${c.hour[0]}。找最后一个字是${c.hour[0]}的那一项：“${c.earth[c.target]}”，在${PALACE[c.target]}。时干宫是<b>${PALACE[c.target]}</b>。`, body(2)),
  ]
}

function framesHeaven(c) {
  const [from, to] = [lodge(c.lead), lodge(c.target)]
  const sources = Array.from({ length: 8 }, (_, i) => turn(from, i))
  const goals = Array.from({ length: 8 }, (_, i) => turn(to, i))
  const still = from === to
  const body = (count, only) => withStrip(
    text(0, 13, '加号右边是地盘，不动；加号左边是天盘，从地盘转过来', 'small') +
      text(0, 42, still ? '取和放是同一个宫，等于没有转' : count ? `已经搬了 ${count} 份，共 8 份` : `从${PALACE[from]}搬到${PALACE[to]}`, 'strong'),
    boardBody({ ...c, heaven: pick(c.heaven, goals.slice(0, count)) }, {
      show: ['earth', 'heaven'], fresh: 'heaven', kind: 'zhuan', order: numbered(goals.slice(0, count)), tags: ['lead', 'target'], note: spin(true),
      hot: only || still ? [from, to] : [sources[count - 1], goals[count - 1]],
      look: (layer, p) => (layer === 'earth' && !still && p === (only ? from : sources[count - 1]) ? 't found' : ''),
      fly: (layer, p, i, lines) => {
        if (layer !== 'heaven' || (!still && p !== goals[count - 1])) return null
        const source = sources[goals.indexOf(p)]
        const [x, y] = spot('heaven', p, i, lines)
        const [sx, sy] = spot('earth', source, i, lines)
        return [sx + c.heaven[p][i].length * 17 - x, sy - y]
      },
    }))
  const lodged = [c.lead === 5 ? '旬首宫是中五，改从坤二取' : '', c.target === 5 ? '时干宫是中五，改放到坤二' : ''].filter(Boolean).join('；')
  const opening = lodged ? `${lodged}。` : `旬首宫是${PALACE[from]}，时干宫是${PALACE[to]}。`
  if (still) {
    return [frame(`${opening}${lodged ? '' : '两个是同一个宫。'}取和放都在${PALACE[to]}，等于没有转。`, body(0, true)),
      frame('所以每一宫的天盘，都和自己的地盘<b>一样</b>。', body(8))]
  }
  return [frame(`${opening}把${PALACE[from]}的地盘搬到<b>${PALACE[to]}</b>，其余七宫跟着转。`, body(0, true)),
    ...sources.map((source, i) => frame(
      `${i ? '取和放各顺时针走一宫：' : ''}${PALACE[source]}的“${c.plate(source).join('、')}”搬到<b>${PALACE[goals[i]]}</b>${source === 2 ? '，两行一起搬' : ''}。`, body(i + 1)))]
}

function framesGods(c) {
  const from = lodge(c.target)
  return dropIn(c, {
    layer: 'gods', title: '八神，按这个次序放', items: GODS, palaces: GODS.map((_, i) => turn(from, (c.yang ? 1 : -1) * i)), kind: 'zhuan',
    show: ['earth', 'heaven', 'gods'], tags: ['lead', 'target'], note: spin(c.yang), start: from,
    first: `${c.target === 5 ? '时干宫是中五，值符改放坤二' : `值符放在时干宫${PALACE[from]}`}。${DUN(c)}，所以沿外圈<b>${TURNING(c.yang)}</b>放。`,
    each: (god, i) => `${god}放<b>${PALACE[turn(from, (c.yang ? 1 : -1) * i)]}</b>。`,
  })
}

function framesStars(c) {
  const items = Array.from({ length: 9 }, (_, i) => STAR_OF[fly(c.lead, i)])
  const palaces = items.map((_, i) => fly(c.target, i))
  return dropIn(c, {
    layer: 'stars', title: `九星，从值符星${c.star}开始接着数`, items, palaces, kind: 'fei',
    show: ['earth', 'heaven', 'gods', 'stars'], tags: ['lead', 'target'], note: '宫号加 1', start: c.target,
    first: `旬首宫${PALACE[c.lead]}的本位星是<b>${c.star}</b>，它就是值符星。阳遁阴遁都一样，宫号每次加 1。`,
    each: (star, i) => (i ? `${palaces[i - 1] === 9 ? '9 号后面接 1 号' : `${palaces[i - 1]} 加 1 是 ${palaces[i]}`}，${star}放<b>${PALACE[palaces[i]]}</b>。`
      : `值符星${star}放到时干宫<b>${PALACE[c.target]}</b>${c.target === 5 ? '，中五也照常放' : ''}。`),
  })
}

function framesWalk(c) {
  const head = Math.floor(GANZHI.indexOf(c.hour) / 10) * 10
  const xun = GANZHI.slice(head, head + 10)
  const unit = c.yang ? '加 1' : '减 1'
  const body = (stops, numbers, count, tags, lodged) => withStrip(
    strip(`从旬首${c.xunName}数到时柱${c.hour}，数一个走一步`, xun, { done: count, now: count, kind: 'fei' }),
    routeBody(stops, 'fei', { numbers, tags: { [c.lead]: ['lead', '旬首宫，从这里起'], ...tags }, hop: true, lodged }))
  const door = c.lead === 5 ? '旬首宫是中五，中五没有门，值使门固定用<b>死</b>门' : `旬首宫${PALACE[c.lead]}的本位门是${c.door}门，所以值使门是<b>${c.door}</b>门`
  const frames = [frame(`${door}。站在${PALACE[c.lead]}，这是 0 步。`, body([c.lead], [0], 0, {}))]
  c.path.slice(1).forEach((p, i) => {
    const last = c.path[i]
    const around = last === (c.yang ? 9 : 1)
    const ends = i + 1 === c.elapsed
    const through = p === 5 && !ends ? '，路过中五也算一步' : ''
    frames.push(frame(`第 ${i + 1} 步，数到${xun[i + 1]}：${around ? (c.yang ? '9 号后面接 1 号' : '1 号后面接 9 号') : `宫号${unit}`}，走到<b>${PALACE[p]}</b>${through}${ends ? '，数完了，停' : ''}。`,
      body(c.path.slice(0, i + 2), c.path.slice(0, i + 2).map((_, k) => k), i + 1, {})))
  })
  const walked = c.path.map((_, k) => k)
  if (c.landing === 5) {
    frames.push(frame('停在中五。中五不放门，所以值使宫改用<b>坤二</b>。', body([...c.path, 2], [...walked, '使'], c.elapsed, { 2: ['zhishi', '值使宫'] }, true)))
  } else {
    frames.push(frame(`${c.elapsed ? '停在' : '时干是甲，走 0 步，就停在'}${PALACE[c.landing]}，所以值使宫是<b>${PALACE[c.zhishi]}</b>。`,
      body(c.path, walked, c.elapsed, { [c.landing]: ['zhishi', '值使宫'] })))
  }
  return frames
}

function framesDoors(c) {
  const palaces = Array.from({ length: 8 }, (_, i) => turn(c.zhishi, i))
  const frames = dropIn(c, {
    layer: 'doors', title: `八门，从值使门${c.door}开始接着数`, items: palaces.map((p) => c.doors[p]), palaces, kind: 'zhuan',
    show: LAYERS, tags: ['zhishi'], note: spin(true), start: c.zhishi,
    first: `值使门${c.door}放在值使宫${PALACE[c.zhishi]}。阳遁阴遁都一样，沿外圈<b>顺时针</b>放。`,
    each: (door, i) => `${door}门放<b>${PALACE[palaces[i]]}</b>${i ? '' : '，旁边标“（使）”'}。`,
  })
  frames.push(frame(`整张盘排好了：<b>${juName(c)}${c.hour}时</b>。`,
    withStrip(strip('八门都排完了', palaces.map((p) => c.doors[p]), { done: 8, kind: 'zhuan' }), boardBody(c, { show: LAYERS }))))
  return frames
}

/** The minute before a term and the minute it begins: same day, same 时辰, two charts. */
function framesBorder(before, after, withJu) {
  const x = (minutes) => 10 + (minutes / 1440) * 430
  const cut = after.since.clock
  const draw = (n) => {
    const c = n === 2 ? after : before
    const at = x(cut) + (n === 2 ? 7 : -7)
    const half = (from, to, chart, cls) => `<rect x="${x(from)}" y="78" width="${x(to) - x(from)}" height="${withJu ? 108 : 60}" class="cell ${cls}"/>` +
      [`用${chart.jieqi}`, ...(withJu ? [`${chart.yuan}不变`, juName(chart)] : [])].map((line, i) => text((x(from) + x(to)) / 2, 114 + i * 28, line, i === 2 ? 'strong' : 't', 'middle')).join('')
    const pointer = `<path d="M${at - 7} 48h14l-7 22z" class="pointer"/>`
    const bottom = withJu ? 186 : 138
    return text(225, 16, `${after.now.month}月${after.now.day}日这一天`, 'strong', 'middle') +
      half(0, cut, before, n === 1 ? 'lead' : '') + half(cut, 1440, after, n === 2 ? 'target' : '') +
      `<line x1="${x(cut)}" y1="72" x2="${x(cut)}" y2="${bottom + 10}" class="mark"/>` + text(x(cut), bottom + 28, `${clock(cut)} 交${after.jieqi}`, 'strong', 'middle') +
      text(10, bottom + 28, '0:00', 'small') + text(440, bottom + 28, '24:00', 'small', 'end') +
      (n ? (n === 2 ? `<g data-fly="-14 0">${pointer}</g>` : pop(pointer)) + text(at + (n === 2 ? 12 : -12), 62, clock(c.now.clock), 'strong', n === 2 ? 'start' : 'end') : '')
  }
  const tell = (c) => (withJu ? `节气是${c.jieqi}，日柱${c.day}仍是${c.yuan}，所以是<b>${juName(c)}</b>` : `用<b>${c.jieqi}</b>`)
  return [
    `${after.jieqi}在这一天 ${clock(cut)} 交节，把这一天分成前后两段。`,
    `${clock(before.now.clock)} 还没交节，${tell(before)}。`,
    `${clock(after.now.clock)} 已经交节，${tell(after)}。`,
  ].map((say, n) => ({ say, svg: svg(say.replace(/<[^>]+>/g, ''), draw(n), FRAME_W, withJu ? 226 : 178) }))
}

/** The days of one term, coloured by 元. */
function framesDays(c) {
  const first = utc(c.since.year, c.since.month, c.since.day)
  const last = c.until ? utc(c.until.year, c.until.month, c.until.day) : first
  const today = (c.now.at - (c.now.at % DAY))
  const days = []
  for (let at = first; at <= last; at += DAY) {
    const date = new Date(at)
    const index = mod(GANZHI.indexOf(c.day) + (at - today) / DAY, 60)
    days.push({ label: `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`, name: GANZHI[index], yuan: Math.floor(index / 5) % 3, group: Math.floor(index / 5) })
  }
  const groups = [...new Set(days.map((d) => d.group))].map((g) => days.filter((d) => d.group === g))
  const draw = (n) => text(0, 14, `${c.jieqi}从 ${moment(c.since)} 到 ${moment(c.until ?? c.now)}`, 'small') + days.map((d, i) => {
    const [x, y] = [(i % 6) * 75, 26 + Math.floor(i / 6) * 62]
    const mine = n > 0 && groups[n - 1].includes(d)
    return `<rect x="${x}" y="${y}" width="75" height="62" class="cell ${n && groups.slice(0, n).some((g) => g.includes(d)) ? `y${d.yuan}` : ''}"/>` +
      text(x + 37.5, y + 18, d.label, 'small', 'middle') + text(x + 37.5, y + 38, d.name, mine ? 'strong' : 't old', 'middle') +
      (n && groups.slice(0, n).some((g) => g.includes(d)) ? text(x + 37.5, y + 55, YUAN[d.yuan], 'small', 'middle') : '')
  }).join('')
  const says = groups.map((g, i) => {
    const span = g.length > 1 ? `${g[0].label}到${g.at(-1).label}` : g[0].label
    return `${i ? '' : '头一天的日柱是' + g[0].name + '。'}${span}的日柱属于<b>${YUAN[g[0].yuan]}</b>，用${PALACE[JU[c.jieqi][g[0].yuan]]}局。`
  })
  return [`这是${c.jieqi}里的每一天，上面是日期，下面是日柱。`, ...says].map((say, n) => ({
    say, svg: svg(say.replace(/<[^>]+>/g, ''), draw(n), FRAME_W, 30 + Math.ceil(days.length / 6) * 62),
  }))
}

const FRAMES = [null, framesTime, framesJu, framesEarth, framesFind, framesHeaven, framesGods, framesStars, framesWalk, framesDoors]
const chartAt = (words, at) => {
  const d = new Date(at)
  return chart(pillars(words, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()))
}
const chartOf = (words, spec) => (spec.key ? layout(spec.key[0] === '阳', Number(spec.key[1]), spec.key.slice(2)) : chartAt(words, Number(spec.at)))

/** spec: { step, key: '阴7丙戌' } for a board, { step, at: minute as a UTC timestamp } for a time, scene for the two extra pictures. */
function framesOf(words, spec) {
  const c = chartOf(words, spec)
  if (spec.scene === 'border') return framesBorder(chartAt(words, c.since.at - 60000), chartAt(words, c.since.at), spec.step === '2')
  if (spec.scene === 'days') return framesDays(c)
  return FRAMES[spec.step](c)
}

if (typeof module !== 'undefined') module.exports = { FRAMES, framesOf, chartOf }
