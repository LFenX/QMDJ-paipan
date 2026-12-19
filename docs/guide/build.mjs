// Builds docs/排盘规则图解.html: node docs/guide/build.mjs
// Figures and tables are generated from engine.js, so the text can be checked against golden/ (test.mjs).
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const here = new URL('./', import.meta.url)
const read = (name) => readFileSync(new URL(name, here), 'utf8')
const require = createRequire(import.meta.url)
const E = require('./engine.js')
Object.assign(globalThis, E) // draw.js shares one scope with engine.js in the page
const D = require('./draw.js')
Object.assign(globalThis, D)
const { STEPS, subSteps } = require('./steps.js')
const { GANZHI, TERMS, YUAN, JU, PALACE, STEMS, BRANCHES, YIQI } = E

export function packedYears() {
  const { solar_terms } = JSON.parse(read('../../data/calendar_1900_2100.json'))
  return Object.keys(solar_terms).sort()
    .map((year) => solar_terms[year].map((value) => {
      const [, day, hour, minute] = value.match(/^\d\d-(\d\d) (\d\d):(\d\d)$/).map(Number)
      return (day * 1440 + hour * 60 + minute).toString(36).padStart(3, '0')
    }).join(''))
}

const figure = (svg, caption, cls = '') => `<figure class="${cls}">${svg}<figcaption>${caption}</figcaption></figure>`
const table = (head, rows, cls = '') =>
  `<div class="scroll"><table class="${cls}"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>` +
  `<tbody>${rows.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((x) => (x.startsWith('<td') ? x : `<td>${x}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`
const FEI = '<span class="way fei">飞</span>'
const ZHUAN = '<span class="way zhuan">转</span>'

const words = packedYears()
const on = (...when) => E.chart(E.pillars(words, ...when))
const sample = on(2025, 7, 27, 12)
// The minute a term begins and the minute before it, the shortest pair that shows two charts in one day.
const solstice = E.term(words, 2025, 11)
const around = [solstice.clock - 1, solstice.clock].map((t) => on(2025, solstice.month, solstice.day, Math.floor(t / 60), t % 60))
const at = (hour) => E.layout(false, 7, hour)
const finished = (c, label, tags = ['lead', 'target', 'zhishi']) => D.board(c, { label, show: D.LAYERS, tags })

function cellKey() {
  const cell = (x, a, b, heaven, earth, door, name) =>
    `<rect x="${x}" y="0" width="190" height="138" class="cell"/>` +
    D.text(x + 11, 28, a, 't') + D.text(x + 179, 28, b, 't', 'end') +
    D.text(x + 84, 77, heaven, 't', 'end') + D.text(x + 95, 77, '+', 't old', 'middle') + D.text(x + 106, 77, earth, 't') +
    D.text(x + 11, 125, door, 't') + D.text(x + 179, 125, name, 'name', 'end')
  return D.svg('一个格子里六样东西的位置',
    cell(0, '八神', '九星', '天盘', '地盘', '八门', '宫名') + cell(210, '值符', '天冲', '甲辰壬', '丙', '惊', '离九'), 400, 138)
}

/** The sixty pairs in rows of ten. mark: the pair of the running example. */
const sixty = (colour, mark) => table(
  Array(11).fill(''),
  YIQI.slice(0, 6).map((lead, row) => [colour ? `${lead.slice(0, 2)}旬` : lead,
    ...GANZHI.slice(row * 10, row * 10 + 10).map((name, i) => {
      const yuan = Math.floor((row * 10 + i) / 5) % 3
      const cls = `${colour ? `y${yuan}` : ''}${name === mark ? ' hit' : ''}`
      return `<td class="${cls}">${name}${colour && i % 5 === 0 ? `<small>${YUAN[yuan]}</small>` : ''}</td>`
    })]), `sixty ${colour ? 'yuan' : ''}`)

const juTable = (names) => table(['节气', ...YUAN], names.map((name) => [name, ...JU[name].map((n, i) =>
  (name === sample.jieqi && YUAN[i] === sample.yuan ? `<td class="hit">${n} 局</td>` : `${n} 局`))]), 'ju')
const yangTerms = [TERMS[23], ...TERMS.slice(0, 11)]
const yinTerms = TERMS.slice(11, 23)

const hourTable = table(['时辰', '钟点', '甲日、己日', '乙日、庚日', '丙日、辛日', '丁日、壬日', '戊日、癸日'],
  [...BRANCHES].map((b, i) => [`${b}时`, i ? `${i * 2 - 1}:00–${i * 2}:59` : '0:00–0:59，<br>以及当天 23:00–23:59',
    ...[0, 1, 2, 3, 4].map((d) => {
      const pair = STEMS[(d * 2 + i) % 10] + b
      return pair === sample.hour && d === STEMS.indexOf(sample.day[0]) % 5 ? `<td class="hit">${pair}</td>` : pair
    })]), 'hours')

const monthTable = table(['从这个节气的交节时刻起', '月支', '甲年、己年', '乙年、庚年', '丙年、辛年', '丁年、壬年', '戊年、癸年'],
  Array.from({ length: 12 }, (_, i) => [TERMS[(i * 2 + 2) % 24], BRANCHES[(i + 2) % 12],
    ...[0, 1, 2, 3, 4].map((y) => STEMS[(y * 2 + 2 + i) % 10] + BRANCHES[(i + 2) % 12])]), 'hours')

const WAY = { fei: FEI, zhuan: ZHUAN, '': '' }
const sourceFigure = figure(D.board(sample, { label: '天盘从哪里取', show: ['earth'], fresh: 'earth', kind: 'zhuan', order: sample.sourceOrder, tags: ['lead', 'target'], note: D.spin(true) }), '取：从旬首宫起，顺时针编号。')
const FIGURES = [
  figure(D.stage(sample, 1), '例子的时间落在大暑里。'),
  figure(D.stage(sample, 2), '日柱定元，节气定阴阳遁，两样合起来定局数。'),
  figure(D.stage(sample, 3), '从兑七起，宫号一路减 1。虚线是把中五抄到坤二。'),
  figure(D.stage(sample, 4), '两个宫找准了，后面几步全靠它们。'),
  sourceFigure + figure(D.stage(sample, 5), '放：从时干宫起，顺时针放下同样编号的内容。'),
  figure(D.stage(sample, 6), '阴遁，所以从离九起逆时针放。'),
  figure(D.stage(sample, 7), '虽然是阴遁，九星仍然按宫号加 1 走。'),
  figure(D.stage(sample, 8), '圆圈里是已经走了几步。震三走到坤二，再走到坎一。'),
  figure(D.stage(sample, 9), '九步做完，盘就排好了。'),
]
/** Tables a step looks things up in. */
const LOOKUP = {
  1: () => `
  <h3>交节那一天，前后是两个局</h3>
  <p>2025 年夏至在 ${D.moment(solstice)} 交节。${D.clock(around[0].now.clock)} 和 ${D.clock(around[1].now.clock)} 只差一分钟，都是${around[0].hour}时，但一个用${around[0].jieqi}，一个用${around[1].jieqi}，排出来是两张盘。</p>
  ${figure(D.termDay(...around), '交节那一分钟起，就用新节气。', 'narrow')}
  <p>没有万年历也能算日柱，见<a href="#more">常见疑问</a>。每年的交节时刻，用万年历查，或者在<a href="#try">换个时间试试</a>里选日期查看。时间直接用北京时间，不换算成当地的真太阳时。</p>
  <h3>时柱表</h3>
  <p>粗框是例子。晚上 23:00 已经是子时，但日柱还是当天的：丁酉日 23:30 查丁日的子时，是庚子。</p>
  ${hourTable}`,
  2: () => `
  <h3>六十甲子表：查元</h3>
  <p>每五个是一组，同组颜色相同，组里第一个下面写着这一组是哪一元。粗框是例子的日柱。</p>
  ${sixty(true, sample.day)}
  <h3>定局表：查局数</h3>
  <p>节气在哪张表里，就是哪种遁。粗框是例子。</p>
  <div class="two">
    <div><h4>阳遁，冬至到芒种</h4>${juTable(yangTerms)}</div>
    <div><h4>阴遁，夏至到大雪</h4>${juTable(yinTerms)}</div>
  </div>
  <p>同一个元里遇到交节，元不变，遁和局数按新节气重新查。不用超神、接气、置闰这些办法。</p>`,
  4: () => `
  <h3>旬首表</h3>
  <p>先找到时柱，再看它那一行的行首，就是旬首。粗框是例子的时柱。</p>
  ${sixty(false, sample.hour)}`,
}

const stepPage = (n) => {
  const s = STEPS[n - 1]
  return `
  <dl class="io"><dt>要用到</dt><dd>${s.need()}</dd></dl>
  <div class="cols">
    <div>
      ${subSteps(sample, n, '例子', true)}
      ${s.five ? `<p class="five"><b>碰到中五：</b>${s.five}</p>` : ''}
    </div>
    <div class="figs">${FIGURES[n - 1]}</div>
  </div>
  <dl class="io done"><dt>做完得到</dt><dd>${s.got(sample)}</dd></dl>
  ${LOOKUP[n]?.() ?? ''}`
}

/** Every part opens with one sentence that says the whole of it. */
const PARTS = [
  { id: 'home', title: '奇门遁甲排盘规则图解', nav: '从这里开始',
    one: '给一个时间，按九步依次做，就能手工排出和程序完全相同的盘。',
    body: () => `
  <div class="cols">
    <div>
      <p>从头到尾用同一个例子：<b>2025 年 7 月 27 日 12:00</b>，排出来就是这张盘，<b>阴遁 7 局丙午时</b>。谢维老师手写的示例也是这一局，可以直接对照。</p>
      <p>第一次看，请先看“先认识”那一页，再看“排盘九步”。左边的目录可以直接跳到任何一步。</p>
      <p class="go"><a href="#know">先认识</a><a href="#steps">排盘九步</a></p>
    </div>
    ${figure(D.stage(sample, 10), '例子的完整结果。')}
  </div>
  <h3>九步一览</h3>
  <p>前两步定出是几局，后七步把内容放进九宫。点步骤名，直接跳到那一步。</p>
  ${table(['步骤', '一句话', '例子做完得到'], STEPS.map((s, i) => [`<a href="#s${i + 1}">${i + 1} ${s.name}</a>`, s.one, s.got(sample)]), 'overview')}` },

  { id: 'read', page: 'know', title: '看懂一张盘',
    one: '一张盘有九个格子，每格叫一个宫；外圈每宫放五样内容，中间的中五只放两样。',
    body: () => `
  <div class="cols">
    <div>
      <p>宫的位置永远不变。宫名最后一个字是<b>宫号</b>：坎一是 1 号，离九是 9 号。</p>
      <p>外圈八宫的五样内容是：八神、九星、天盘、地盘、八门。加号<b>左边是天盘，右边是地盘</b>。</p>
      <p><b>中五只有九星和地盘</b>，没有八神、八门、天盘，空着是对的。</p>
      <p>坤二的地盘有两行：上面一行是坤二自己的，下面一行是从中五抄来的。</p>
    </div>
    <div class="figs">${figure(cellKey(), '左边是每样内容的位置，右边是例子里离九宫的实际内容。')}${figure(D.stage(sample, 10), '整张盘。')}</div>
  </div>` },

  { id: 'walk', page: 'know', title: '分清“飞”和“转”',
    one: '放东西时，“下一个宫是哪个”只有两种算法：飞按宫号走，转沿外圈走。',
    body: () => `
  <p>处处都一样：<b>看到蓝色就按飞，看到紫红色就按转</b>。图上圆圈里的数字是走的先后，这里从坎一出发；实际从哪个宫出发，每一步会写明。</p>
  <div class="two">
    ${figure(D.route('飞：按宫号从一到九', [1, 2, 3, 4, 5, 6, 7, 8, 9], 'fei', { close: true }),
    `${FEI} 按<b>宫号</b>走，九个宫都走，包括中五。<br>宫号加 1：1、2、3……9，9 之后回到 1。<br>宫号减 1：9、8、7……1，1 之后回到 9。`)}
    ${figure(D.route('转：沿外圈顺时针', E.RING, 'zhuan', { close: true, loose: true }),
    `${ZHUAN} 沿<b>外圈</b>走，只走八个宫，不进中五。<br>顺时针：坎一、艮八、震三、巽四、离九、坤二、兑七、乾六，再回到坎一。<br>逆时针：把这个次序倒过来走。`)}
  </div>` },

  { id: 'fixed', page: 'know', title: '固定不变的配置',
    one: '每个宫原本配一颗星、一扇门，几样东西各有固定次序，排任何一张盘都一样。',
    body: () => `
  <div class="cols">
    ${figure(D.board({ ...E.layout(true, 1, '甲子'), zhishi: 0 }, { label: '各宫原本配的星和门', show: ['stars', 'doors'] }), '右上是本位星，左下是本位门。中五有星（天禽），没有门。')}
    <dl class="order">
      <dt>地盘九项</dt><dd>${YIQI.join('、')}</dd>
      <dt>八神</dt><dd>${E.GODS.join('、')}</dd>
      <dt>九星</dt><dd>${E.STAR_OF.slice(1).join('、')}<br>也就是坎一到离九的本位星，按宫号 1 到 9</dd>
      <dt>八门</dt><dd>${E.RING.map((p) => E.DOOR_OF[p]).join('、')}<br>也就是从坎一起，沿外圈顺时针的本位门</dd>
    </dl>
  </div>
  <p>“值符星”是九星之一，“值符”是八神之一，是两样东西，不要混。</p>` },

  ...STEPS.map((s, i) => ({ id: `s${i + 1}`, page: 'steps', n: i + 1, way: s.way, title: s.name, one: s.one, body: () => stepPage(i + 1) })),

  { id: 'sum', title: '九步总表',
    one: '记不清某一步从哪起、往哪走，就查这张表。',
    body: () => table(['步骤', '走法', '从哪起', '阳遁', '阴遁', '碰到中五'], [
      ['1 查节气、日柱、时柱', '查表', '', '', '', ''],
      ['2 定局', '查表', '', '冬至到芒种', '夏至到大雪', ''],
      ['3 排地盘', FEI, '局数那一宫', '宫号加 1', '宫号减 1', '照常放，再抄一份到坤二'],
      ['4 找旬首宫和时干宫', '查表', '', '', '', '两个宫都可能是中五'],
      ['5 排天盘', ZHUAN, '旬首宫的内容放到时干宫', '顺时针', '顺时针', '改用坤二'],
      ['6 排八神', ZHUAN, '时干宫', '顺时针', '<b>逆时针</b>', '改用坤二'],
      ['7 排九星', FEI, '时干宫', '宫号加 1', '宫号加 1', '照常放'],
      ['8 找值使宫', FEI, '旬首宫', '宫号加 1', '宫号减 1', '从中五出发、路过中五都照走，停在中五才改用坤二'],
      ['9 排八门', ZHUAN, '值使宫', '顺时针', '顺时针', '不放门'],
    ].map(([name, ...rest]) => [`<a href="#s${name[0]}">${name}</a>`, ...rest]), 'sum') },

  { id: 'lead5', page: 'cases', title: '旬首宫是中五',
    one: '天盘从坤二取，九星用中五的天禽，值使门用死门，并且从中五起走。',
    body: () => `
  <p>以<b>阴遁 7 局丙戌时</b>为例，地盘与前面的例子相同，只换了时柱。丙戌在甲申旬，旬首“甲申庚”在中五。</p>
  <div class="cols">
    <div>
      <ul>
        <li>第 5 步，天盘：从<b>坤二</b>开始取，两行“甲寅癸、甲申庚”一起搬到时干宫离九。</li>
        <li>第 7 步，九星：用<b>中五</b>的本位星天禽，放到离九。</li>
        <li>第 8 步，值使：固定用死门，<b>从中五起走</b>。丙戌走 2 步，中五、巽四、震三，停在震三。</li>
      </ul>
      <p class="warn">值使<b>不是</b>从坤二起走。从坤二走会停在离九，那是错的。</p>
    </div>
    <div class="figs">${figure(D.stage(at('丙戌'), 8), '从中五起走 2 步，停在震三。')}${figure(finished(at('丙戌'), '阴遁7局丙戌时，完整的盘'), '阴遁 7 局丙戌时。')}</div>
  </div>` },

  { id: 'target5', page: 'cases', title: '时干宫是中五',
    one: '天盘和值符改放坤二，值符星照常放中五。',
    body: () => `
  <p>以<b>阴遁 7 局庚戌时</b>为例。时干是庚，“甲申庚”在中五；旬首“甲辰壬”在震三。</p>
  <div class="cols">
    <div>
      <ul>
        <li>第 5 步，天盘：震三的“甲辰壬”搬到<b>坤二</b>。</li>
        <li>第 6 步，八神：值符放<b>坤二</b>。</li>
        <li>第 7 步，九星：值符星天冲放<b>中五</b>，不改放坤二。</li>
      </ul>
      <p>所以这种盘里，值符和值符星不在同一个宫，这是对的。</p>
    </div>
    ${figure(finished(at('庚戌'), '阴遁7局庚戌时，完整的盘'), '阴遁 7 局庚戌时。值符在坤二，天冲在中五。')}
  </div>` },

  { id: 'land5', page: 'cases', title: '值使停在中五',
    one: '中五不放门，所以值使门改放坤二，其余七门从坤二起顺时针排。',
    body: () => `
  <p>以<b>阴遁 7 局辛亥时</b>为例。旬首宫是震三，辛亥要走 7 步。</p>
  <div class="cols">
    <div>
      <ul>
        <li>第 8 步，值使：阴遁每步宫号减 1，震三、坤二、坎一、离九、艮八、兑七、乾六、中五，正好停在中五，所以值使宫改用<b>坤二</b>。</li>
        <li>第 9 步，八门：“伤（使）”放坤二，其余七门从坤二起顺时针放。</li>
      </ul>
    </div>
    <div class="figs">${figure(D.stage(at('辛亥'), 8), '圆圈里是已经走了几步，从 0 开始。')}${figure(finished(at('辛亥'), '阴遁7局辛亥时，完整的盘'), '阴遁 7 局辛亥时。')}</div>
  </div>` },

  { id: 'jia', page: 'cases', title: '时干是甲',
    one: '时干宫就是旬首宫，走 0 步，所以天盘、九星、八门都留在原位。',
    body: () => `
  <p>以<b>阴遁 7 局甲辰时</b>为例。</p>
  <div class="cols">
    <div>
      <ul>
        <li>天盘和地盘一样。</li>
        <li>九星、八门都在本位。</li>
        <li>八神从旬首宫震三起，照样按阴遁逆时针排。</li>
      </ul>
      <p>旬首宫是中五的甲时（例如这一局的甲申时）也一样，只是值符和值使都放坤二。</p>
    </div>
    ${figure(finished(at('甲辰'), '阴遁7局甲辰时，完整的盘'), '阴遁 7 局甲辰时。震三同时是旬首宫、时干宫和值使宫。')}
  </div>` },

  { id: 'try', title: '换个时间试试',
    one: '选一个公历日期和时间，九步会按这个时间重新排一遍，可以拿来核对自己手排的结果。',
    body: () => '<div id="app"><noscript>这一页需要浏览器允许运行脚本，其他各页不受影响。</noscript></div>' },

  { id: 'more', title: '常见疑问',
    one: '农历、直接输入干支、年柱月柱这些不影响九步的问题，都放在这里。',
    body: () => `
  <h3>农历怎么排</h3>
  <p>先换成公历日期，再按九步排，没有第二套规则。闰月是单独的一个月：2025 年六月初三是公历 6 月 27 日，<b>闰六月初三</b>是公历 7 月 27 日，两天的盘不同。</p>
  <h3>没有万年历，怎么算日柱</h3>
  <p>2000 年 1 月 1 日是戊午日，每往后一天，六十甲子往后挪一个；往前一天，就往前挪一个。满 60 天回到原处。</p>
  <p class="eg"><i>例子</i>2025 年 7 月 27 日在它之后 9339 天，9339 除以 60 余 39，从戊午往后数 39 个，就是丁酉。</p>
  <h3>直接输入干支怎么排</h3>
  <p>跳过第 1 步，用填入的<b>节气、日柱、时柱</b>从第 2 步做起。年柱和月柱只显示，不影响九宫。程序也不检查这几个干支能不能真的凑成同一天。</p>
  <h3>不同时间排出同一张盘，是不是错了</h3>
  <p>不是。阴阳遁、局数、时柱一共有 2 × 9 × 60 = 1080 种组合，其中有些组合按规则排出来九宫内容完全相同，所以不同的盘是 1054 张。例如同一局的甲寅时和癸亥时总是同一张。要区分，就写全名，例如“阴遁 7 局丙午时”。</p>
  <h3>标题里的年柱和月柱怎么来</h3>
  <p>它们不影响九宫，只用于显示。<b>年柱</b>在立春的交节时刻换，不在正月初一换：公历年份减 4，除以 60 的余数，就是从甲子（算 0）起往后数几个；立春交节之前，用上一年的年份算。<b>月柱</b>在下表每个节气的交节时刻换，按年柱的第一个字查。</p>
  ${monthTable}
  <h3>适用范围</h3>
  <p>公历 1900 年 2 月 1 日到 2100 年 12 月 31 日。按这里的规则算出的全部 1080 种组合，九宫与程序逐格相同。</p>` },
]
const partsOf = (id) => PARTS.filter((part) => part.page === id)
const single = (id) => PARTS.find((part) => part.id === id)
/** One page per kind of content, in reading order. */
export const pages = [
  single('home'),
  { id: 'know', title: '先认识', one: '排盘之前，先看懂盘面、两种走法和固定不变的配置。', parts: partsOf('know') },
  { id: 'steps', title: '排盘九步', one: '前两步定出是几局，后七步把内容放进九宫。', parts: partsOf('steps') },
  { id: 'cases', title: '特殊情况', one: '碰到中五，或者时干是甲，照这里的例子做。', parts: partsOf('cases') },
  single('sum'), single('try'), single('more'),
]

const label = (p) => p.nav ?? p.title
const link = (p) => `<a href="#${p.id}">${p.n ? `<span>${p.n}</span>` : ''}${label(p)}</a>`
const menu = () => `<ol>${pages.map((page) => `<li>${link(page)}${page.parts ? `<ol>${page.parts.map((part) => `<li>${link(part)}</li>`).join('')}</ol>` : ''}</li>`).join('')}</ol>`
const partHtml = (p) => `
  <section class="part" id="${p.id}" data-title="${p.n ? `第 ${p.n} 步 ` : ''}${p.title}">
  <h2 tabindex="-1">${p.n ? `<span class="n">第 ${p.n} 步</span>` : ''}${p.title}${WAY[p.way ?? '']}</h2>
  <p class="one">${p.one}</p>
  ${p.body().trim()}
  </section>`
const pageHtml = (p, i) => {
  const [back, next] = [pages[i - 1], pages[i + 1]]
  return `
<section class="page" id="${p.id}" data-title="${label(p)}">
  <h1 tabindex="-1">${p.title}</h1>
  ${p.parts ? `<p class="lead">${p.one}</p>${p.parts.map(partHtml).join('')}` : `<p class="one">${p.one}</p>\n  ${p.body().trim()}`}
  <nav class="turn" aria-label="翻页">${back ? `<a class="back" href="#${back.id}"><small>上一页</small>${label(back)}</a>` : ''}${next ? `<a class="next" href="#${next.id}"><small>下一页</small>${label(next)}</a>` : ''}</nav>
</section>`
}
const mark = '<svg class="mark-logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9"/>' +
  [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) =>
    `<rect x="${7 + col * 6.75}" y="${7 + row * 6.75}" width="4.5" height="4.5" rx="1" class="dot${(row + col) % 2 ? ' mid' : row === 1 && col === 1 ? ' on' : ''}"/>`)).join('') + '</svg>'
const body = () => `
<header id="bar"><button type="button" id="toggle" aria-expanded="false" aria-controls="menu">目录</button>
<a class="brand" href="#home">${mark}奇门遁甲<small>排盘规则</small></a>
<button type="button" id="theme">深色</button></header>
<nav id="menu" aria-label="目录">${menu()}</nav>
<main>${pages.map(pageHtml).join('\n')}
</main>`

export const render = () => `<!DOCTYPE html>
<!-- 由 docs/guide/build.mjs 生成，不要直接改这个文件 -->
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>奇门遁甲排盘规则图解</title>
<style>
${read('style.css').trim()}
</style>
<script>
document.documentElement.classList.add('paged')
if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme = 'dark'
try { document.documentElement.dataset.theme = localStorage.getItem('qmdj-guide-theme') ?? document.documentElement.dataset.theme ?? 'light' } catch { /* storage may be off */ }
</script>
</head>
<body>
<svg width="0" height="0" class="defs" aria-hidden="true"><defs>
${['fei', 'zhuan', 'copy'].map((k) => `<marker id="tip-${k}" class="tip ${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0L10 5L0 10z"/></marker>`).join('\n')}
</defs></svg>
${body().trim()}
<script>
${read('engine.js').trim()}
${read('draw.js').trim()}
${read('steps.js').trim()}
const YEARS = '${packedYears().join(' ')}'.split(' ')
${read('app.js').trim()}
</script>
</body>
</html>
`

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(new URL('../排盘规则图解.html', here), render())
}
