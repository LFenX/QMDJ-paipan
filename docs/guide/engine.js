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

/** The i-th solar term of a year. words: one packed string per year from 1900 (see build.mjs). */
function term(words, year, i) {
  const packed = words[year - 1900]?.slice(i * 3, i * 3 + 3)
  if (!packed) return null // the term after the last one in the table
  const minutes = parseInt(packed, 36)
  const month = Math.floor(i / 2) + 1
  return { name: TERMS[i], year, month, day: Math.floor(minutes / 1440), clock: minutes % 1440, at: utc(year, month, 0) + minutes * 60000 }
}

function pillars(words, y, m, d, h, minute = 0) {
  const now = utc(y, m, d) + (h * 60 + minute) * 60000
  const terms = TERMS.map((_, i) => term(words, y, i))
  const index = terms.filter((t) => t.at <= now).length - 1
  const since = index < 0 ? term(words, y - 1, 23) : terms[index]
  const until = index === 23 ? term(words, y + 1, 0) : terms[index + 1]
  const year = index >= 2 ? y : y - 1
  const month = mod(Math.floor(index / 2) - 1, 12)
  const day = mod((utc(y, m, d) - utc(2000, 1, 1)) / DAY + 54, 60)
  const branch = Math.floor((h + 1) / 2) % 12
  return {
    year: GANZHI[mod(year - 4, 60)],
    month: STEMS[(mod(year - 4, 10) * 2 + 2 + month) % 10] + BRANCHES[(month + 2) % 12],
    day: GANZHI[day],
    hour: STEMS[((day % 10) * 2 + branch) % 10] + BRANCHES[branch],
    jieqi: since.name,
    since, until, now: { year: y, month: m, day: d, clock: h * 60 + minute, at: now },
    today: terms.find((t) => t.month === m && t.day === d),
  }
}

function chart(p) {
  const at = TERMS.indexOf(p.jieqi)
  const yang = at < 11 || at === 23
  const yuan = Math.floor(GANZHI.indexOf(p.day) / 5) % 3
  return { ...p, yuan: YUAN[yuan], ...layout(yang, JU[p.jieqi][yuan], p.hour) }
}

const DUN = (c) => (c.yang ? '阳遁' : '阴遁')

if (typeof module !== 'undefined') {
  module.exports = {
    STEMS, BRANCHES, GANZHI, TERMS, YUAN, JU, PALACE, GRID, RING, YIQI, GODS, STAR_OF, DOOR_OF, DUN,
    fly, turn, lodge, layout, term, pillars, chart,
  }
}
