// Chart engine of the illustrated guide. The build script draws every figure with it and the page reuses it
// for the try-it section, so a figure can never disagree with the rules. Checked against golden/ in test.mjs.
const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const GANZHI = Array.from({ length: 60 }, (_, i) => STEMS[i % 10] + BRANCHES[i % 12])
const TERMS = ('小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 ' +
  '小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至').split(' ')
const YUAN = ['上元', '中元', '下元']
const JU = {}
;('285 396 852 963 174 396 417 528 417 528 639 936 825 714 258 147 936 714 693 582 693 582 471 174')
  .split(' ').forEach((numbers, i) => { JU[TERMS[i]] = [...numbers].map(Number) })

// Palaces are 1-9 here, as in the text.
const PALACE = ['', '坎一', '坤二', '震三', '巽四', '中五', '乾六', '兑七', '艮八', '离九']
const GRID = [4, 9, 2, 3, 5, 7, 8, 1, 6]
const RING = [1, 8, 3, 4, 9, 2, 7, 6] // clockwise
const YIQI = ['甲子戊', '甲戌己', '甲申庚', '甲午辛', '甲辰壬', '甲寅癸', '丁', '丙', '乙']
const GODS = ['值符', '螣蛇', '太阴', '六合', '白虎', '玄武', '九地', '九天']
const STAR_OF = ['', '天蓬', '天芮', '天冲', '天辅', '天禽', '天心', '天柱', '天任', '天英']
const DOOR_OF = ['', '休', '死', '伤', '杜', '', '开', '惊', '生', '景']

const mod = (n, m) => ((n % m) + m) % m
const fly = (palace, steps) => mod(palace - 1 + steps, 9) + 1
const turn = (palace, steps) => RING[mod(RING.indexOf(palace) + steps, 8)]
const lodge = (palace) => (palace === 5 ? 2 : palace)

/** Everything the seven steps produce, with the order in which each item is placed. */
function layout(yang, ju, hour) {
  const step = yang ? 1 : -1
  const earth = {}
  const earthOrder = {}
  YIQI.forEach((item, i) => {
    earth[fly(ju, step * i)] = item
    earthOrder[fly(ju, step * i)] = i + 1
  })
  const plate = (palace) => (palace === 2 ? [earth[2], earth[5]] : [earth[palace]])

  const index = GANZHI.indexOf(hour)
  const xun = Math.floor(index / 10)
  const elapsed = index % 10
  const find = (test) => Number(Object.keys(earth).find((palace) => test(earth[palace])))
  const lead = find((item) => item === YIQI[xun])
  const target = hour[0] === '甲' ? lead : find((item) => item.at(-1) === hour[0])

  const heaven = {}, gods = {}, stars = {}, doors = {}
  const ringOrder = {}, godOrder = {}, starOrder = {}, doorOrder = {}, sourceOrder = {}
  const path = Array.from({ length: elapsed + 1 }, (_, i) => fly(lead, step * i))
  const landing = path.at(-1)
  const zhishi = lodge(landing)
  for (let i = 0; i < 8; i++) {
    const to = turn(lodge(target), i)
    const from = turn(lodge(lead), i)
    heaven[to] = plate(from)
    ringOrder[to] = i + 1
    sourceOrder[from] = i + 1
    const godAt = turn(lodge(target), step * i)
    gods[godAt] = GODS[i]
    godOrder[godAt] = i + 1
    const doorAt = turn(zhishi, i)
    doors[doorAt] = DOOR_OF[from]
    doorOrder[doorAt] = i + 1
  }
  for (let i = 0; i < 9; i++) {
    stars[fly(target, i)] = STAR_OF[fly(lead, i)]
    starOrder[fly(target, i)] = i + 1
  }
  return {
    yang, ju, hour, xun: YIQI[xun], xunName: YIQI[xun].slice(0, 2), elapsed, lead, target, path, landing, zhishi,
    star: STAR_OF[lead], door: DOOR_OF[lodge(lead)], earth, plate, heaven, gods, stars, doors,
    earthOrder, ringOrder, sourceOrder, godOrder, starOrder, doorOrder,
  }
}

const DAY = 86400000
const utc = (y, m, d) => Date.UTC(y, m - 1, d)

/** words: one packed string per year from 1900, the 24 term days first (see build.mjs). */
function pillars(words, y, m, d, h) {
  const days = [...words[y - 1900].slice(0, 24)].map((c) => parseInt(c, 32))
  let index = -1
  days.forEach((day, i) => {
    if (utc(y, Math.floor(i / 2) + 1, day) <= utc(y, m, d)) index = i
  })
  const jieqi = TERMS[mod(index, 24)]
  const year = index >= 2 ? y : y - 1
  const month = mod(Math.floor(index / 2) - 1, 12)
  const day = mod((utc(y, m, d) - utc(2000, 1, 1)) / DAY + 54, 60)
  const branch = Math.floor((h + 1) / 2) % 12
  return {
    year: GANZHI[mod(year - 4, 60)],
    month: STEMS[(mod(year - 4, 10) * 2 + 2 + month) % 10] + BRANCHES[(month + 2) % 12],
    day: GANZHI[day],
    hour: STEMS[((day % 10) * 2 + branch) % 10] + BRANCHES[branch],
    jieqi,
  }
}

function chart(p) {
  const at = TERMS.indexOf(p.jieqi)
  const yang = at < 11 || at === 23
  const yuan = Math.floor(GANZHI.indexOf(p.day) / 5) % 3
  return { ...p, yuan: YUAN[yuan], ...layout(yang, JU[p.jieqi][yuan], p.hour) }
}

const DUN = (c) => (c.yang ? '阳遁' : '阴遁')

/** What happens in each step of this very chart, in words. */
function narrate(c) {
  const P = (n) => `<b>${PALACE[n]}</b>`
  const way = c.yang ? '顺飞（宫号加 1）' : '逆飞（宫号减 1）'
  const jia = c.hour[0] === '甲'
  const lodged = (n) => (n === 5 ? `${P(5)}，按规定改放${P(2)}` : P(n))
  return [
    `${DUN(c)} ${c.ju} 局，所以“甲子戊”放${P(c.ju)}。${DUN(c)}，后面八个${way}，依次放完九宫。` +
      `最后把中五的“${c.earth[5]}”抄一份到坤二，写在“${c.earth[2]}”下面。`,
    `${c.hour}属于${c.xunName}旬，旬首是“${c.xun}”，它在地盘的${P(c.lead)}，这就是<b>旬首宫</b>。` +
      (jia ? `时干是“甲”，甲没有自己的位置，所以时干宫就是旬首宫，也是${P(c.target)}。`
        : `时干是“${c.hour[0]}”，地盘上的“${c.earth[c.target]}”在${P(c.target)}，这就是<b>时干宫</b>。`),
    `把${c.lead === 5 ? `坤二（旬首在中五，借坤二）` : PALACE[c.lead]}的地盘“${c.plate(lodge(c.lead)).join('、')}”` +
      `搬到${lodged(c.target)}，作为那里的天盘。其余七宫按顺时针次序跟着转，相对位置不变。`,
    `“值符”放${lodged(c.target)}。${DUN(c)}，其余七神从这里起<b>${c.yang ? '顺' : '逆'}时针</b>排。`,
    `旬首宫是${PALACE[c.lead]}，它的本位星是“${c.star}”，放到时干宫${P(c.target)}。` +
      `其余八星按固定次序，一律<b>顺飞</b>。${c.target === 5 ? '九星可以进中五，不用改放坤二。' : ''}`,
    `值使门是“${c.door}”${c.lead === 5 ? '（旬首在中五，固定用死门）' : `（${PALACE[c.lead]}的本位门）`}。` +
      `从${c.xunName}数到${c.hour}要走 ${c.elapsed} 步，从${PALACE[c.lead]}起${way}` +
      (c.elapsed ? `：${c.path.map((n) => PALACE[n]).join('、')}。` : '，一步不走。') +
      `值使落${lodged(c.landing)}。`,
    `以${P(c.zhishi)}的“${c.door}”为第一个，其余七门按“休生伤杜景死惊开”的循环次序，一律<b>顺时针</b>排。`,
  ]
}

if (typeof module !== 'undefined') {
  module.exports = {
    STEMS, BRANCHES, GANZHI, TERMS, YUAN, JU, PALACE, GRID, RING, YIQI, GODS, STAR_OF, DOOR_OF, DUN,
    fly, turn, lodge, layout, pillars, chart, narrate,
  }
}
