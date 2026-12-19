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
const { GANZHI, TERMS, YUAN, JU, PALACE, STEMS, BRANCHES, YIQI } = E

export function packedYears() {
  const { solar_terms } = JSON.parse(read('../../data/calendar_1900_2100.json'))
  return Object.keys(solar_terms).sort()
    .map((year) => solar_terms[year].map((date) => Number(date.slice(3)).toString(32)).join(''))
}

const figure = (svg, caption, cls = '') => `<figure class="${cls}">${svg}<figcaption>${caption}</figcaption></figure>`
const table = (head, rows, cls = '') =>
  `<div class="scroll"><table class="${cls}"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>` +
  `<tbody>${rows.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((x) => (x.startsWith('<td') ? x : `<td>${x}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`
const FEI = '<span class="way fei">飞</span>'
const ZHUAN = '<span class="way zhuan">转</span>'

const sample = E.chart(E.pillars(packedYears(), 2025, 7, 27, 12))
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

function dayBar() {
  const x = (hour) => 20 + (hour / 24) * 560
  return D.svg('2025年12月21日的交节时刻是晚上23点03分，但这一整天都算冬至',
    `<rect x="${x(0) - 0}" y="34" width="560" height="44" class="cell target"/>` +
    D.text(300, 62, '12 月 21 日这一整天，都按“冬至”排盘', 't', 'middle') +
    `<line x1="${x(23.05)}" y1="22" x2="${x(23.05)}" y2="90" class="mark"/>` +
    D.text(x(23.05), 14, '真正交节 23:03', 'small', 'end') +
    D.text(x(0), 98, '0:00', 'small', 'middle') + D.text(x(8), 98, '8:00 排盘，也算冬至', 'small', 'middle') +
    D.text(x(24), 98, '24:00', 'small', 'middle') + `<line x1="${x(8)}" y1="70" x2="${x(8)}" y2="84" class="mark thin"/>`, 600, 104)
}

const sixty = (colour) => table(
  [colour ? '' : '旬首', ...Array.from({ length: 10 }, (_, i) => (colour ? '' : `走 ${i} 步`))],
  YIQI.slice(0, 6).map((lead, row) => [colour ? `${lead.slice(0, 2)}旬` : lead,
    ...GANZHI.slice(row * 10, row * 10 + 10).map((name, i) => {
      const yuan = Math.floor((row * 10 + i) / 5) % 3
      return colour ? `<td class="y${yuan}">${name}${i % 5 === 0 ? `<small>${YUAN[yuan]}</small>` : ''}</td>` : name
    })]), `sixty ${colour ? 'yuan' : ''}`)

const juTable = (names) => table(['节气', ...YUAN], names.map((name) => [name, ...JU[name].map((n) => `${n} 局`)]), 'ju')
const yangTerms = [TERMS[23], ...TERMS.slice(0, 11)]
const yinTerms = TERMS.slice(11, 23)

const hourTable = table(['时辰', '钟点', '甲日、己日', '乙日、庚日', '丙日、辛日', '丁日、壬日', '戊日、癸日'],
  [...BRANCHES].map((b, i) => [`${b}时`, i ? `${i * 2 - 1}:00–${i * 2}:59` : '0:00–0:59，<br>以及当天 23:00–23:59',
    ...[0, 1, 2, 3, 4].map((d) => STEMS[(d * 2 + i) % 10] + b)]), 'hours')

const monthTable = table(['从这个节气当天起', '月支', '甲年、己年', '乙年、庚年', '丙年、辛年', '丁年、壬年', '戊年、癸年'],
  Array.from({ length: 12 }, (_, i) => [TERMS[(i * 2 + 2) % 24], BRANCHES[(i + 2) % 12],
    ...[0, 1, 2, 3, 4].map((y) => STEMS[(y * 2 + 2 + i) % 10] + BRANCHES[(i + 2) % 12])]), 'hours')

const say = E.narrate(sample)
const STEPS = ['地盘', '找旬首宫和时干宫', '天盘', '八神', '九星', '找值使宫', '八门']
/** facts answers the same five questions in every step; the repetition is what removes the guessing. */
const step = (n, way, facts, extra, figures, below = '') => `
<section class="step" id="step${n}">
  <h3><span class="n">${n}</span>${STEPS[n - 1]}${way}</h3>
  <div class="cols">
    <div>
      <dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      ${extra}
      <p class="eg"><b>例子：</b>${say[n - 1]}</p>
    </div>
    <div class="figs">${figures}</div>
  </div>
  ${below}
</section>`

const body = () => `
<header class="top">
  <div>
    <h1>奇门遁甲排盘规则图解</h1>
    <p class="lead">给一个时间，按这一页从上往下做，就能手工排出和程序完全相同的盘。</p>
    <p>从头到尾用同一个例子：<b>2025 年 7 月 27 日 12:00</b>，排出来是<b>阴遁 7 局丙午时</b>，就是开头这张盘。谢维老师手写的示例也是这一局，可以直接对照。</p>
    <nav aria-label="目录"><ol>
      <li><a href="#read">看懂一张盘</a></li>
      <li><a href="#walk">分清“飞”和“转”</a></li>
      <li><a href="#time">从时间定出几局</a></li>
      <li><a href="#steps">七步布盘</a></li>
      <li><a href="#five">碰到中五怎么办</a></li>
      <li><a href="#try">换个时间，看每一步</a></li>
      <li><a href="#more">容易争论的地方</a></li>
    </ol></nav>
  </div>
  ${D.stage(sample, 8)}
</header>

<section id="read">
  <h2>看懂一张盘</h2>
  <div class="cols">
    <div>
      <p>一张盘有九个格子，每格叫一个<b>宫</b>。宫的位置永远不变，宫名最后一个字就是<b>宫号</b>：坎一是 1 号，离九是 9 号。</p>
      <p>除中五以外，每个宫有五样内容：八神、九星、天盘、地盘、八门。加号<b>左边是天盘，右边是地盘</b>。</p>
      <p><b>中五只有九星和地盘</b>，没有八神、八门、天盘，空着是对的。</p>
      <p>坤二的地盘有两行：上面一行是坤二自己的，下面一行是从中五抄来的。</p>
    </div>
    ${figure(cellKey(), '左边是每样内容的位置，右边是例子里离九宫的实际内容。')}
  </div>
</section>

<section id="walk">
  <h2>分清“飞”和“转”</h2>
  <p>布盘就是把一串东西按顺序放进各宫。“下一个宫是哪个”有两种算法，<b>看到蓝色就按飞，看到红色就按转</b>，全页都是这样。</p>
  <div class="two">
    ${figure(D.route('飞：按宫号从一到九', [1, 2, 3, 4, 5, 6, 7, 8, 9], 'fei', { close: true }),
    `${FEI} 按<b>宫号</b>走，九个宫都走，包括中五。<br>宫号加 1：1、2、3……9，9 之后回到 1。这叫<b>顺飞</b>。<br>宫号减 1：9、8、7……1，1 之后回到 9。这叫<b>逆飞</b>。`)}
    ${figure(D.route('转：沿外圈顺时针', E.RING, 'zhuan', { close: true, loose: true }),
    `${ZHUAN} 沿<b>外圈</b>走，只走八个宫，不进中五。<br>顺时针：坎一、艮八、震三、巽四、离九、坤二、兑七、乾六，再回到坎一。<br>逆时针：把这个次序倒过来走。`)}
  </div>
  <p>图上圆圈里的数字是走的先后，从坎一出发。实际排盘从哪个宫出发，每一步会写明。</p>
</section>

<section id="time">
  <h2>从时间定出几局</h2>
  <p>布盘只需要两样东西：<b>几局</b>（阳遁或阴遁，1 到 9），和<b>时柱</b>。按下面六行依次查。</p>
  ${table(['要查的', '例子的结果', '怎么得来'], [
    ['节气', sample.jieqi, '7 月 22 日交大暑，8 月 7 日才交立秋，所以 7 月 27 日在大暑里。'],
    ['日柱', sample.day, '查万年历。'],
    ['时柱', sample.hour, '12:00 是午时；丁日的午时是丙午。'],
    ['元', sample.yuan, '用<b>日柱</b>查六十甲子表，丁酉是上元。'],
    ['阴阳遁', E.DUN(sample), '大暑在夏至到大雪之间，是阴遁。'],
    ['局', `${sample.ju} 局`, '定局表里，大暑那一行、上元那一列是 7。'],
  ], 'chain')}

  <h3>节气：交节那天，从 0 点起就算新节气</h3>
  <p>只看日期，不看钟点。哪怕晚上 11 点才真正交节，当天早上排盘也用新节气。交节日期以程序自带的历表为准，在<a href="#try">换个时间，看每一步</a>里选日期就能查到。</p>
  ${figure(dayBar(), '2025 年冬至的例子。', 'narrow')}

  <h3>日柱：半夜 0 点换日</h3>
  <p>晚上 23 点虽然已经是子时，<b>日柱仍然用当天的</b>，到 0 点才换成下一天。</p>
  <p>没有万年历也能算：2000 年 1 月 1 日是戊午日，每往后一天，六十甲子往后挪一个，满 60 天回到原处。例如 2025 年 7 月 27 日在它之后 9339 天，9339 除以 60 余 39，从戊午往后数 39 个，就是丁酉。</p>

  <h3>时柱：先定时辰，再按日干查</h3>
  <p>例：丁酉日 23:30 是子时，丁日的子时查得<b>庚子</b>，用的还是丁酉这一天。</p>
  ${hourTable}

  <h3>元：只看日柱</h3>
  <p>在表里找到日柱。每五个是一组，同组颜色相同，组里第一个干支下面写着这一组是哪一元。</p>
  ${sixty(true)}
  <p>元<b>只由日柱决定</b>，与节气已经过了几天无关。不用超神、接气、置闰这些办法。</p>

  <h3>阴阳遁和局：查定局表</h3>
  <p>先看节气在哪张表里，就知道是阳遁还是阴遁。再看节气那一行、元那一列，交叉处就是局数。</p>
  <div class="two">
    <div><h4>阳遁，冬至到芒种</h4>${juTable(yangTerms)}</div>
    <div><h4>阴遁，夏至到大雪</h4>${juTable(yinTerms)}</div>
  </div>
</section>

<section id="steps">
  <h2>七步布盘</h2>
  <p>每一步都回答同样几个问题。图中<b>彩色的字是这一步新放的</b>，圆圈里的数字是放的先后，灰色的字是前面已经放好的。</p>
  <p>另外要先记住各宫<b>原本配的星和门</b>，后面几步会用到。这张图永远不变：</p>
  <div class="cols home">
    ${figure(D.board({ ...E.layout(true, 1, '甲子'), zhishi: 0 }, { label: '各宫原本配的星和门', show: ['stars', 'doors'] }), '右上是本位星，左下是本位门。中五有星（天禽），没有门。')}
    <div>
      <p><b>九星的次序</b>（从坎一起，按宫号 1 到 9）：<br>${E.STAR_OF.slice(1).join('、')}</p>
      <p><b>八门的次序</b>（从坎一起，沿外圈顺时针）：<br>${E.RING.map((p) => E.DOOR_OF[p]).join('、')}</p>
      <p><b>八神的次序</b>：<br>${E.GODS.join('、')}</p>
      <p><b>地盘九项的次序</b>：<br>${YIQI.join('、')}</p>
    </div>
  </div>

  ${step(1, FEI, [
    ['放什么', `地盘九项，次序固定：${YIQI.join('、')}`],
    ['从哪起', '几局就从几号宫起。7 局从兑七起'],
    ['哪个方向', '阳遁宫号加 1，阴遁宫号减 1'],
    ['中五', '照常放。九项放完后，<b>把中五那一项再抄到坤二</b>，写在坤二自己那项的下面'],
  ], '', figure(D.stage(sample, 1), '从兑七起，宫号一路减 1。虚线是把中五抄到坤二。'))}

  ${step(2, '', [
    ['旬首宫', '用<b>时柱</b>查下面的表。它在哪一行，行首就是旬首。旬首在地盘的哪个宫，那个宫就是旬首宫'],
    ['时干宫', '时柱的第一个字是时干。地盘上<b>最后一个字</b>和时干相同的那一项在哪个宫，那个宫就是时干宫'],
    ['时干是甲', '地盘上没有单独的“甲”，规定<b>时干宫就是旬首宫</b>'],
    ['中五', '找的时候<b>只认原来的位置，不看抄到坤二的那一份</b>。所以旬首宫和时干宫都可能是中五'],
  ], '', figure(D.stage(sample, 2), '两个宫找准了，后面全靠它们。'),
  '<h4>查旬首的表</h4><p>例：丙午在“甲辰壬”那一行，所以旬首是甲辰壬。它在“走 2 步”那一列，这个数留到后面“6 找值使宫”时用。</p>' + sixty(false))}

  ${step(3, ZHUAN, [
    ['放什么', '外圈八个宫的地盘，原样搬一遍，写在加号左边'],
    ['从哪起', '先把<b>旬首宫</b>的地盘搬到<b>时干宫</b>，这是第 1 个'],
    ['哪个方向', '旬首宫的顺时针下一宫，搬到时干宫的顺时针下一宫，依次八个。<b>阳遁阴遁都一样</b>'],
    ['坤二', '坤二的两行要<b>一起搬</b>，搬到哪里都是两行'],
    ['中五', '旬首宫是中五，就从坤二开始取；时干宫是中五，就从坤二开始放'],
  ], '', figure(D.board(sample, { label: '第三步，从哪里取', show: ['earth'], fresh: 'earth', kind: 'zhuan', order: sample.sourceOrder, tags: ['lead', 'target'], note: D.spin(true) }), '取：从旬首宫起，顺时针编号。') +
    figure(D.stage(sample, 3), '放：从时干宫起，顺时针放下同样编号的内容。'))}

  ${step(4, ZHUAN, [
    ['放什么', `八神，次序固定：${E.GODS.join('、')}`],
    ['从哪起', '值符放时干宫'],
    ['哪个方向', '<b>阳遁顺时针，阴遁逆时针</b>。三个“转”的步骤里，只有这一步分阴阳'],
    ['中五', '时干宫是中五，值符改放坤二'],
  ], '', figure(D.stage(sample, 4), '阴遁，所以从离九起逆时针放。'))}

  ${step(5, FEI, [
    ['放什么', `九星，次序固定：${E.STAR_OF.slice(1).join('、')}`],
    ['从哪起', '旬首宫的<b>本位星</b>放到时干宫。这颗星叫<b>值符星</b>，放完从它往后接着排，天英之后回到天蓬'],
    ['哪个方向', '<b>一律宫号加 1，阳遁阴遁都一样</b>'],
    ['中五', '照常放一颗星，不改放坤二'],
  ], '<p>“值符星”是九星之一，“值符”是八神之一，是两样东西。时干宫不是中五时，它们在同一个宫。</p>',
  figure(D.stage(sample, 5), '虽然是阴遁，九星仍然按宫号加 1 走。'))}

  ${step(6, FEI, [
    ['找什么', '值使门落在哪个宫。旬首宫的<b>本位门</b>就是<b>值使门</b>；旬首宫是中五时没有本位门，固定用<b>死门</b>'],
    ['从哪起', '旬首宫。站在旬首宫不动，算走 0 步'],
    ['走几步', '查旬首的表，看时柱在哪一列。也就是看时干：甲走 0 步，乙走 1 步，依次加 1，癸走 9 步'],
    ['哪个方向', '阳遁宫号加 1，阴遁宫号减 1'],
    ['中五', '从中五出发就从中五走，路过中五也算一步。只有<b>走完正好停在中五</b>，值使门才改放坤二'],
  ], '', figure(D.stage(sample, 6), '丙午要走 2 步：震三走到坤二，再走到坎一。圆圈里是已经走了几步。'))}

  ${step(7, ZHUAN, [
    ['放什么', `八门，次序固定：${E.RING.map((p) => E.DOOR_OF[p]).join('、')}`],
    ['从哪起', '值使门放在上面“6 找值使宫”找到的宫，旁边标“（使）”。从它往后接着排，开之后回到休'],
    ['哪个方向', '<b>一律顺时针，阳遁阴遁都一样</b>'],
    ['中五', '不放门'],
  ], '', figure(D.stage(sample, 7), '七步做完，盘就排好了。'))}

  <h3>七步总表</h3>
  ${table(['步骤', '走法', '从哪起', '阳遁', '阴遁', '碰到中五'], [
    ['1 地盘', FEI, '局数那一宫', '宫号加 1', '宫号减 1', '照常放，再抄一份到坤二'],
    ['2 找两个宫', '查表', '', '', '', '两个宫都可能是中五'],
    ['3 天盘', ZHUAN, '旬首宫的内容放到时干宫', '顺时针', '顺时针', '改用坤二'],
    ['4 八神', ZHUAN, '时干宫', '顺时针', '<b>逆时针</b>', '改用坤二'],
    ['5 九星', FEI, '时干宫', '宫号加 1', '宫号加 1', '照常放'],
    ['6 值使宫', FEI, '旬首宫', '宫号加 1', '宫号减 1', '从中五出发、路过中五都照走，停在中五才改放坤二'],
    ['7 八门', ZHUAN, '值使宫', '顺时针', '顺时针', '不放门'],
  ], 'sum')}
</section>

<section id="five">
  <h2>碰到中五怎么办</h2>
  <p>规则前面都写了，这里各举一个例子。四张盘都是阴遁 7 局，地盘与上面的例子相同，只换时柱。</p>

  <h3>旬首宫是中五：丙戌时</h3>
  <div class="cols">
    <div>
      <p>丙戌在甲申旬，旬首“甲申庚”在中五。</p>
      <ul>
        <li>天盘：从<b>坤二</b>开始取，两行“甲寅癸、甲申庚”一起搬到时干宫离九。</li>
        <li>九星：用<b>中五</b>的本位星天禽，放到离九。</li>
        <li>值使：固定用死门，<b>从中五起走</b>。丙戌走 2 步，宫号 5、4、3，落震三。</li>
      </ul>
      <p class="warn">值使<b>不是</b>从坤二起走。从坤二走会是 2、1、9，落到离九，那是错的。初稿写的是从坤二起飞，以这里为准。</p>
    </div>
    <div class="figs">${figure(D.stage(at('丙戌'), 6), '从中五起走 2 步，落震三。')}${figure(finished(at('丙戌'), '阴遁7局丙戌时，完整的盘'), '阴遁 7 局丙戌时。')}</div>
  </div>

  <h3>时干宫是中五：庚戌时</h3>
  <div class="cols">
    <div>
      <p>时干是庚，“甲申庚”在中五。旬首“甲辰壬”在震三。</p>
      <ul>
        <li>天盘：震三的“甲辰壬”搬到<b>坤二</b>。</li>
        <li>八神：值符放<b>坤二</b>。</li>
        <li>九星：值符星天冲放<b>中五</b>，不改放坤二。</li>
      </ul>
      <p>所以这种盘里，值符和值符星不在同一个宫，这是对的。</p>
    </div>
    ${figure(finished(at('庚戌'), '阴遁7局庚戌时，完整的盘'), '阴遁 7 局庚戌时。值符在坤二，天冲在中五。')}
  </div>

  <h3>值使停在中五：辛亥时</h3>
  <div class="cols">
    <div>
      <p>旬首宫是震三，辛亥要走 7 步，宫号每步减 1：3、2、1、9、8、7、6、5，停在中五。</p>
      <p>中五不放门，所以值使门“伤”改放<b>坤二</b>，其余七门从坤二起顺时针排。</p>
    </div>
    <div class="figs">${figure(D.stage(at('辛亥'), 6), '圆圈里是已经走了几步，从 0 开始。')}${figure(finished(at('辛亥'), '阴遁7局辛亥时，完整的盘'), '阴遁 7 局辛亥时。')}</div>
  </div>

  <h3>时干是甲：甲辰时</h3>
  <div class="cols">
    <div>
      <p>时干宫就是旬首宫，步数是 0，所以什么都没有移动：</p>
      <ul>
        <li>天盘和地盘一样。</li>
        <li>九星、八门都在本位。</li>
        <li>八神从旬首宫震三起，照样按阴遁逆时针排。</li>
      </ul>
      <p>旬首宫是中五的甲时（例如这一局的甲申时）也一样，只是值符和值使都放坤二。</p>
    </div>
    ${figure(finished(at('甲辰'), '阴遁7局甲辰时，完整的盘'), '阴遁 7 局甲辰时。震三同时是旬首宫、时干宫和值使宫。')}
  </div>
</section>

<section id="try">
  <h2>换个时间，看每一步</h2>
  <p>选一个公历日期和钟点，再点步骤，图和说明会按这个时间重新排。可以拿来核对自己手排的结果。</p>
  <div id="app"><noscript>这一节需要浏览器允许运行脚本，其他各节不受影响。</noscript></div>
</section>

<section id="more">
  <h2>容易争论的地方</h2>
  <h3>农历怎么排</h3>
  <p>先把农历换成公历日期，再按上面的规则排，没有第二套规则。闰月是单独的一个月：2025 年六月初三是公历 6 月 27 日，<b>闰六月初三</b>是公历 7 月 27 日，两天的盘不同。</p>
  <h3>直接输入干支怎么排</h3>
  <p>布盘只用到填入的<b>节气、日柱、时柱</b>。年柱和月柱只显示，不影响九宫。程序也不检查这几个干支能不能真的凑成同一天。</p>
  <h3>不同时间排出同一张盘，是不是错了</h3>
  <p>不是。阴阳遁、局数、时柱一共有 2 × 9 × 60 = 1080 种组合，其中有些组合按规则排出来九宫内容完全相同，所以不同的盘是 1054 张。例如同一局的甲寅时和癸亥时总是同一张。要区分，就写全名，例如“阴遁 7 局丙午时”。</p>
  <h3>标题里的年柱和月柱怎么来</h3>
  <p>它们不影响九宫，只用于显示。<b>年柱</b>在立春当天换，不在正月初一换：公历年份减 4，除以 60 的余数，就是从甲子（算 0）起往后数几个；1 月 1 日到立春前一天，用上一年的年份算。<b>月柱</b>在下表每个节气当天换，按年柱的天干查。</p>
  ${monthTable}
  <h3>适用范围</h3>
  <p>公历 1900 年 2 月 1 日到 2100 年 12 月 31 日。按本页规则算出的全部 1080 种组合，九宫与原程序逐格相同。</p>
</section>
<footer><a href="#top">回到顶部</a></footer>`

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
</head>
<body id="top">
<svg width="0" height="0" class="defs" aria-hidden="true"><defs>
${['fei', 'zhuan', 'copy'].map((k) => `<marker id="tip-${k}" class="tip ${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0L10 5L0 10z"/></marker>`).join('\n')}
</defs></svg>
<main>${body()}
</main>
<script>
${read('engine.js').trim()}
${read('draw.js').trim()}
const YEARS = '${packedYears().join(' ')}'.split(' ')
${read('app.js').trim()}
</script>
</body>
</html>
`

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(new URL('../排盘规则图解.html', here), render())
}
