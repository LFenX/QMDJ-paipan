// Builds docs/排盘规则图解.html and the copy on the website: node docs/guide/build.mjs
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
Object.assign(globalThis, require('./steps.js')) // and so does anim.js
const { STEPS, subSteps } = globalThis
const { framesOf, chartOf } = require('./anim.js')
const { WORDS, NEW_WORDS, CASES } = require('./content.js')
const { GANZHI, TERMS, YUAN, JU, PALACE, STEMS, BRANCHES, YIQI, juName } = E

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
const API_DOCS = 'https://qmdj.lfen.ink/'
const FEI = '<span class="way fei">飞</span>'
const ZHUAN = '<span class="way zhuan">转</span>'

const words = packedYears()
const on = (...when) => E.chart(E.pillars(words, ...when))
const sample = on(2025, 7, 27, 12)
const solstice = E.term(words, 2025, 11)
function cellKey() {
  const cell = (x, a, b, heaven, earth, door, name) =>
    `<rect x="${x}" y="0" width="190" height="138" class="cell"/>` +
    D.text(x + 11, 28, a, 't l-gods') + D.text(x + 179, 28, b, 't l-stars', 'end') +
    D.text(x + 84, 77, heaven, 't l-heaven', 'end') + D.text(x + 95, 77, '+', 't old', 'middle') + D.text(x + 106, 77, earth, 't l-earth') +
    D.text(x + 11, 125, door, 't l-doors') + D.text(x + 179, 125, name, 'name', 'end')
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
  (name === sample.jieqi && YUAN[i] === sample.yuan ? `<td class="hit">${PALACE[n]}局</td>` : `${PALACE[n]}局`))]), 'ju')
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
/** An animation. Its last picture is printed into the page, so paper and browsers without scripts still show the result. */
function player(spec, caption) {
  const frames = framesOf(words, spec)
  const data = Object.entries(spec).map(([name, value]) => ` data-${name}="${value}"`).join('')
  return `<figure class="player"${data}><div class="still">${frames.at(-1).svg}</div>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`
}
const CAPTIONS = [
  '例子的时间落在大暑里。', '日柱定元，节气定阴阳遁，两样合起来定局。', '从兑七起，宫号一路减 1，最后把中五抄到坤二。',
  '两个宫找准了，后面几步全靠它们。', '外圈八宫一起转，每搬一份，取的宫和放的宫都顺时针走一宫。', '阴遁，所以从离九起逆时针放。',
  '虽然是阴遁，九星仍然按宫号加 1 走。', '圆圈里是已经走了几步。震三走到坤二，再走到坎一。', '九步做完，盘就排好了。',
]
const explain = (keys) => keys.map((key) => `<dt>${WORDS[key][0]}</dt><dd>${WORDS[key][1]}</dd>`).join('')
/** The new words of a step: one explanation at a time, chosen by name. Without scripts all of them are listed. */
const terms = (keys) => `<div class="terms">
        <h3 class="first">先弄懂${keys.length > 1 ? '这几个词' : '这个词'}</h3>
        <div class="chips">${keys.map((key, i) => `<button type="button" data-term="${i}" aria-pressed="${!i}">${WORDS[key][0]}</button>`).join('')}</div>
        <dl class="words">${keys.map((key, i) => `<div${i ? '' : ' class="on"'}><dt>${WORDS[key][0]}</dt><dd>${WORDS[key][1]}</dd></div>`).join('')}</dl>
      </div>`
/** A page whose content does not fit one screen is cut into views, chosen by the tabs under its title. */
const views = (id, list) => `
  <nav class="tabs views" aria-label="本页内容">${list.map(([name, label], i) => `<a href="#${i ? name : id}">${label}</a>`).join('')}</nav>
  ${list.map(([name, label, html]) => `<div class="pane" id="${name}">\n  <h2>${label.replace(/<.*/, '')}</h2>\n${html.trim()}\n  </div>`).join('\n  ')}`
const BOARD_KEY = '<span class="l-gods">八神</span><span class="l-stars">九星</span><span class="l-heaven">天盘</span><span class="l-earth">地盘</span><span class="l-doors">八门</span>'

/** A special case: its text, and its animation, which stands beside the list. */
function caseHtml(n, item) {
  const when = item.when && E.pillars(words, ...item.when).now.at
  const spec = { step: String(n), ...(item.scene && { scene: item.scene }), ...(item.key ? { key: item.key } : { at: when ?? (item.scene === 'border' ? solstice.at : sample.now.at) }) }
  const c = chartOf(words, spec)
  const name = item.key ? `${juName(c)}${c.hour}时` : item.scene === 'days' ? `2025 年${c.jieqi}` : item.scene ? `2025 年${c.jieqi}这一天` : `${c.now.month}月${c.now.day}日 ${D.clock(c.now.clock)}`
  const lines = (item.subs ?? []).map((i) => STEPS[n - 1].subs[i - 1][2](c))
  return [`
  <details class="case" open>
    <summary>${item.title}</summary>
      <p>${item.rule}</p>
      ${lines.length ? `<p class="eg"><i>例如${/^\d/.test(name) ? ' ' : ''}${name}</i>${lines.join('<br>')}</p>` : `<p class="eg"><i>例如${/^\d/.test(name) ? ' ' : ''}${name}</i>${framesOf(words, spec).slice(1).map((f) => f.say).join('<br>')}</p>`}
  </details>`, player(spec, item.title)]
}
/** Tables a step looks things up in: [tab, content]. */
const LOOKUP = {
  1: [['时柱表', () => `
  <p>没有万年历也能算日柱，见<a href="#more">常见疑问</a>。每年的交节时刻，用万年历查，或者在<a href="#try">换个时间试试</a>里选日期查看。时间直接用北京时间，不换算成当地的真太阳时。</p>
  <p>粗框是例子。晚上 23:00 已经是子时，但日柱还是当天的：丁酉日 23:30 查丁日的子时，是庚子。</p>
  ${hourTable}`]],
  2: [['六十甲子表', () => `
  <p>每五个是一组，同组颜色相同，组里第一个下面写着这一组是哪一元。粗框是例子的日柱。</p>
  ${sixty(true, sample.day)}`], ['定局表', () => `
  <p>节气在哪张表里，就是哪种遁。粗框是例子。</p>
  <div class="two">
    <div><h4>阳遁，冬至到芒种</h4>${juTable(yangTerms)}</div>
    <div><h4>阴遁，夏至到大雪</h4>${juTable(yinTerms)}</div>
  </div>`]],
  4: [['旬首表', () => `
  <p>先找到时柱，再看它那一行的行首，就是旬首。粗框是例子的时柱。</p>
  ${sixty(false, sample.hour)}`]],
}

const casesHtml = (list) => `
  <div class="cols main cases">
    <div>${list.map(([text]) => text).join('')}
    </div>
    <div class="shots">${list.map(([, shot]) => shot).join('')}</div>
  </div>`

const stepPage = (n) => {
  const s = STEPS[n - 1]
  const count = CASES[n].length
  const how = `
  <div class="cols main">
    <div>
      ${NEW_WORDS[n].length ? terms(NEW_WORDS[n]) : ''}
      <dl class="io"><dt>要用到</dt><dd>${s.need()}</dd></dl>
      ${subSteps(sample, n, '例子', true)}
      <dl class="io done"><dt>做完得到</dt><dd>${s.got(sample)}</dd></dl>
      <p class="also"><a href="#s${n}-cases">这一步还有 ${count} 种特殊情况，排盘前先看一遍</a></p>
    </div>
    ${player({ step: String(n), at: sample.now.at }, CAPTIONS[n - 1])}
  </div>`
  const list = [[`s${n}-how`, '做法', how], [`s${n}-cases`, `特殊情况<i>${count}</i>`, casesHtml(CASES[n].map((item) => caseHtml(n, item)))]]
  LOOKUP[n]?.forEach(([name, html], i) => list.push([`s${n}-table${i ? i + 1 : ''}`, name, html()]))
  return views(`s${n}`, list)
}

/** Every part opens with one sentence that says the whole of it. */
const PARTS = [
  { id: 'home', title: '奇门遁甲排盘规则图解', nav: '从这里开始',
    one: '给一个时间，按九步依次做，就能手工排出和程序完全相同的盘。',
    body: () => `
  <div class="cols">
    <div>
      <p>从头到尾用同一个例子：<b>2025 年 7 月 27 日 12:00</b>，排出来就是这张盘，<b>阴遁兑七局丙午时</b>。谢维老师手写的示例也是这一局，可以直接对照。</p>
      <p>第一次看，先看“先认识”里的四页，再从第 1 步看起。每一步都配了动画，可以播放、暂停，也可以一下一下地点“前进”。</p>
      <p>遇到不懂的词，看<a href="#words">名词解释</a>。目录里可以直接跳到任何一步。</p>
      <p class="go"><a href="#read">先看懂一张盘</a><a href="#s1">直接看第 1 步</a><a href="#try">换个时间试试</a></p>
      <h3>直接用软件排盘</h3>
      <p>客户端输入时间就能出盘，用的是同一套规则。下载的始终是最新版，<a href="${API_DOCS}#download">安卓版和安装说明在这里</a>。</p>
      <p class="go"><a href="${API_DOCS}download">下载 Windows 客户端</a></p>
    </div>
    ${figure(D.fullBoard(sample), `例子的完整结果。${BOARD_KEY}`, 'result')}
  </div>` },

  { id: 'read', group: 'know', title: '看懂一张盘',
    one: '一张盘有九个格子，每格叫一个宫；外圈每宫放五样内容，中间的中五只放两样。',
    body: () => `
  <div class="cols">
    <div>
      <p>宫的位置永远不变。宫名最后一个字是<b>宫号</b>：坎一是 1 号，离九是 9 号。</p>
      <p>外圈八宫的五样内容是：八神、九星、天盘、地盘、八门。加号<b>左边是天盘，右边是地盘</b>。</p>
      <p><b>中五只有九星和地盘</b>，没有八神、八门、天盘，空着是对的。</p>
      <p>坤二的地盘有两行：上面一行是坤二自己的，下面一行是从中五抄来的。</p>
      ${figure(cellKey(), '左边是每样内容的位置，右边是例子里离九宫的实际内容。')}
    </div>
    ${figure(D.fullBoard(sample), `整张盘。${BOARD_KEY}`)}
  </div>` },

  { id: 'words', group: 'know', title: '名词解释',
    one: '排盘时会遇到的词，都用大白话说一遍；每一步用到的词，在那一步的开头还会再讲。',
    body: () => `
  ${views('words', [['时间', ['ganzhi', 'jiazi', 'zhu', 'jieqi', 'shichen', 'yuan', 'xun', 'shigan']], ['定局和盘面', ['dun', 'ju', 'jiugong', 'dipan', 'tianpan', 'jigong']],
    ['放进九宫的东西', ['qiyi', 'dunjia', 'bashen', 'jiuxing', 'bamen', 'benwei', 'zhifu', 'zhishi']]].map(([name, keys], i) =>
    [`words-${i + 1}`, name, `  <dl class="words">${explain(keys)}</dl>`]))}` },

  { id: 'walk', group: 'know', title: '分清“飞”和“转”',
    one: '放东西时，“下一个宫是哪个”只有两种算法：飞按宫号走，转沿外圈走。',
    body: () => `
  <p>处处都一样：<b>看到蓝色就按飞，看到紫红色就按转</b>。图上圆圈里的数字是走的先后，这里从坎一出发；实际从哪个宫出发，每一步会写明。</p>
  <div class="two">
    ${figure(D.route('飞：按宫号从一到九', [1, 2, 3, 4, 5, 6, 7, 8, 9], 'fei', { close: true }),
    `${FEI} 按<b>宫号</b>走，九个宫都走，包括中五。<br>宫号加 1：1、2、3……9，9 之后回到 1。<br>宫号减 1：9、8、7……1，1 之后回到 9。`)}
    ${figure(D.route('转：沿外圈顺时针', E.RING, 'zhuan', { close: true, loose: true }),
    `${ZHUAN} 沿<b>外圈</b>走，只走八个宫，不进中五。<br>顺时针：坎一、艮八、震三、巽四、离九、坤二、兑七、乾六，再回到坎一。<br>逆时针：把这个次序倒过来走。`)}
  </div>` },

  { id: 'fixed', group: 'know', title: '固定不变的配置',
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

  { id: 'steps', title: '排盘九步', nav: '九步总览',
    one: '前两步定出是哪一局，后七步把内容放进九宫。每一步一页，它的特殊情况也写在那一页。',
    body: () => `
  ${views('steps', [['steps-one', '每步一句话', `
  <p>按次序从第 1 步看起，每页最下面可以翻到下一步；也可以点步骤名，直接跳过去。</p>
  ${table(['步骤', '一句话', '例子做完得到'], STEPS.map((s, i) => [`<a href="#s${i + 1}">${i + 1} ${s.name}</a>`, s.one, s.got(sample)]), 'overview')}`],
  ['sum', '从哪起、往哪走', `
  <p>排熟以后，记不清某一步从哪起、往哪走，就查这张表。</p>
  ${table(['步骤', '走法', '从哪起', '阳遁', '阴遁', '碰到中五'], [
      ['1 查节气、日柱、时柱', '查表', '', '', '', ''],
      ['2 定局', '查表', '', '冬至到芒种', '夏至到大雪', ''],
      ['3 排地盘', FEI, '局名里的那一宫', '宫号加 1', '宫号减 1', '照常放，再抄一份到坤二'],
      ['4 找旬首宫和时干宫', '查表', '', '', '', '两个宫都可能是中五'],
      ['5 排天盘', ZHUAN, '旬首宫的内容放到时干宫', '顺时针', '顺时针', '改用坤二'],
      ['6 排八神', ZHUAN, '时干宫', '顺时针', '<b>逆时针</b>', '改用坤二'],
      ['7 排九星', FEI, '时干宫', '宫号加 1', '宫号加 1', '照常放'],
      ['8 找值使宫', FEI, '旬首宫', '宫号加 1', '宫号减 1', '从中五出发、路过中五都照走，停在中五才改用坤二'],
      ['9 排八门', ZHUAN, '值使宫', '顺时针', '顺时针', '不放门'],
    ].map(([name, ...rest]) => [`<a href="#s${name[0]}">${name}</a>`, ...rest]), 'sum')}`]])}` },

  ...STEPS.map((s, i) => ({ id: `s${i + 1}`, group: 'steps', n: i + 1, way: s.way, title: s.name, one: s.one, body: () => stepPage(i + 1) })),

  { id: 'try', title: '换个时间试试',
    one: '选一个公历日期和时间，九步会按这个时间重新排一遍，可以拿来核对自己手排的结果。',
    body: () => '<div id="app"><noscript>这一页需要浏览器允许运行脚本，其他各页不受影响。</noscript></div>' },

  { id: 'more', title: '常见疑问',
    one: '农历、直接输入干支、年柱月柱这些不影响九步的问题，都放在这里。',
    body: () => `
  <div class="faq">
  <section>
  <h3>农历怎么排</h3>
  <p>先换成公历日期，再按九步排，没有第二套规则。闰月是单独的一个月：2025 年六月初三是公历 6 月 27 日，<b>闰六月初三</b>是公历 7 月 27 日，两天的盘不同。</p>
  </section>
  <section>
  <h3>没有万年历，怎么算日柱</h3>
  <p>2000 年 1 月 1 日是戊午日，每往后一天，六十甲子往后挪一个；往前一天，就往前挪一个。满 60 天回到原处。</p>
  <p class="eg"><i>例子</i>2025 年 7 月 27 日在它之后 9339 天，9339 除以 60 余 39，从戊午往后数 39 个，就是丁酉。</p>
  </section>
  <section>
  <h3>直接输入干支怎么排</h3>
  <p>跳过第 1 步，用填入的<b>节气、日柱、时柱</b>从第 2 步做起。年柱和月柱只显示，不影响九宫。程序也不检查这几个干支能不能真的凑成同一天。</p>
  </section>
  <section>
  <h3>不同时间排出同一张盘，是不是错了</h3>
  <p>不是。阴阳遁、局、时柱一共有 2 × 9 × 60 = 1080 种组合，其中有些组合按规则排出来九宫内容完全相同，所以不同的盘是 1054 张。例如同一局的甲寅时和癸亥时总是同一张。要区分，就写全名，例如“阴遁兑七局丙午时”。</p>
  </section>
  <section>
  <h3>标题里的年柱和月柱怎么来</h3>
  <p>它们不影响九宫，只用于显示。<b>年柱</b>在立春的交节时刻换，不在正月初一换：公历年份减 4，除以 60 的余数，就是从甲子（算 0）起往后数几个；立春交节之前，用上一年的年份算。<b>月柱</b>在下表每个节气的交节时刻换，按年柱的第一个字查。</p>
  ${monthTable}
  </section>
  <section>
  <h3>适用范围</h3>
  <p>公历 1900 年 2 月 1 日到 2100 年 12 月 31 日。按这里的规则算出的全部 1080 种组合，九宫与程序逐格相同。</p>
  </section>
  </div>` },
]
/** One page per topic, in reading order. */
export const pages = PARTS
const SECTIONS = [['', ['home']], ['先认识', 'know'], ['排盘九步', 'steps'], ['动手和查疑', ['try', 'more']]]

const label = (p) => p.nav ?? p.title
const named = (p) => (p.n ? `第 ${p.n} 步　${p.title}` : label(p))
const link = (p) => `<a href="#${p.id}">${p.n ? `<span>${p.n}</span>` : ''}${label(p)}</a>`
const menu = () => SECTIONS.map(([name, which]) => `${name ? `<h2>${name}</h2>` : ''}<ol>${
  pages.filter((p) => (Array.isArray(which) ? which.includes(p.id) : p.id === which || p.group === which)).map((p) => `<li>${link(p)}</li>`).join('')}</ol>`).join('\n')
const pageHtml = (p, i) => {
  const [back, next] = [pages[i - 1], pages[i + 1]]
  return `
<section class="page" id="${p.id}" data-title="${named(p)}">
  <h1 tabindex="-1">${p.n ? `<span class="n">第 ${p.n} 步</span>` : ''}${p.title}${WAY[p.way ?? '']}</h1>
  <p class="one">${p.one}</p>
  ${p.body().trim()}
  <nav class="turn" aria-label="翻页">${back ? `<a class="back" href="#${back.id}"><small>${back.n ? '上一步' : '上一页'}</small>${named(back)}</a>` : ''}${next ? `<a class="next" href="#${next.id}"><small>${next.n ? '下一步' : '下一页'}</small>${named(next)}</a>` : ''}</nav>
</section>`
}
const icon = read('../../assets/qmdj.svg').trim()
const mark = icon.replace('<svg', '<svg class="mark-logo" aria-hidden="true"')
const body = () => `
<aside id="side">
<div id="bar"><a class="brand" href="#home">${mark}<span>奇门遁甲排盘<small>规则图解</small></span></a>
<button type="button" id="toggle" aria-expanded="false" aria-controls="menu">目录</button></div>
<nav id="menu" aria-label="目录">${menu()}
<h2>软件</h2><ol><li><a href="${API_DOCS}#download">下载客户端</a></li><li><a href="${API_DOCS}#legacy">旧版和 Python 文件</a></li><li><a href="${API_DOCS}">API 文档</a></li></ol>
<button type="button" id="theme">深色</button></nav>
</aside>
<main>${pages.map(pageHtml).join('\n')}
</main>`

/** The file people open by hand, and the same file served at https://qmdj.lfen.ink/guide. */
export const OUTPUTS = ['docs/排盘规则图解.html', 'client/cmd/qmdj-api/site/guide.html']

export const render = () => `<!DOCTYPE html>
<!-- 由 docs/guide/build.mjs 生成，不要直接改这个文件 -->
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>奇门遁甲排盘规则图解</title>
<meta name="description" content="按九步手工排出奇门遁甲的盘，每一步都有说明和动画。">
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(icon)}">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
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
${['fei', 'zhuan'].map((k) => `<marker id="tip-${k}" class="tip ${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0L10 5L0 10z"/></marker>`).join('\n')}
</defs></svg>
${body().trim()}
<script>
${read('engine.js').trim()}
${read('draw.js').trim()}
${read('steps.js').trim()}
${read('anim.js').trim()}
const YEARS = '${packedYears().join(' ')}'.split(' ')
${read('app.js').trim()}
</script>
</body>
</html>
`

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  for (const path of OUTPUTS) writeFileSync(new URL(`../../${path}`, here), render())
}
