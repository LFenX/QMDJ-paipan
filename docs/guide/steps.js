// The nine steps in words. One source for the step pages and the try-it page, so the two cannot drift apart.
// Every sub-step has a rule (how) and its outcome in a given chart (eg).
const ringWalk = (from) => Array.from({ length: 8 }, (_, i) => turn(from, i))
const isJia = (c) => c.hour[0] === '甲'
const unit = (c) => (c.yang ? '加 1' : '减 1')
const lodgedName = (n) => (n === 5 ? '中五，改用坤二' : PALACE[n])

const STEPS = [
  {
    name: '查节气、日柱、时柱', way: '',
    one: '把时间换成三样东西：节气、日柱、时柱。后面八步都从这三样推出来。',
    need: () => '要排的年、月、日、时、分（北京时间）',
    subs: [
      ['查节气', '找到最近一个已经交过的节气。精确到交节的那一分钟：早于它用旧节气，从它开始用新节气。',
        (c) => `${c.since.name}在 ${moment(c.since)} 交节，已经过了${c.until ? `；${c.until.name}要到 ${moment(c.until)}，还没到` : ''}。所以是<b>${c.jieqi}</b>。`],
      ['查日柱', '查万年历上这一天的干支。半夜 0:00 换日，23:00 不换日。', (c) => `${c.now.month} 月 ${c.now.day} 日是<b>${c.day}</b>日。`],
      ['查时柱', '先看钟点是哪个时辰，再用日柱的第一个字，到本页的时柱表里查。',
        (c) => `${clock(c.now.clock)} 是${c.hour[1]}时。日柱第一个字是${c.day[0]}，${c.day[0]}日的${c.hour[1]}时是<b>${c.hour}</b>。`],
    ],
    got: (c) => `节气${c.jieqi}，日柱${c.day}，时柱${c.hour}`,
  },
  {
    name: '定局', way: '',
    one: '用日柱查出“元”，用节气查出阳遁还是阴遁，再用节气和元查出是几局。',
    need: () => '第 1 步的节气和日柱',
    subs: [
      ['定元', '在六十甲子表里找到日柱，看它属于上元、中元还是下元。元只看日柱，与节气已经过了几天无关。', (c) => `日柱${c.day}，属于<b>${c.yuan}</b>。`],
      ['定阳遁还是阴遁', '节气从冬至到芒种是阳遁，从夏至到大雪是阴遁。', (c) => `${c.jieqi}在${c.yang ? '冬至到芒种' : '夏至到大雪'}之间，是<b>${DUN(c)}</b>。`],
      ['定几局', '查定局表。节气那一行和元那一列，交叉处的数字就是局数。', (c) => `${c.jieqi}那一行、${c.yuan}那一列，是<b>${c.ju}</b>。`],
    ],
    got: (c) => `${DUN(c)} ${c.ju} 局`,
  },
  {
    name: '排地盘', way: 'fei',
    one: '从局数那一宫起，把地盘九项按固定次序，一宫放一项，放满九宫。',
    need: () => '第 2 步的阳遁或阴遁、局数',
    subs: [
      ['放第一项', '几局就从几号宫起，把“甲子戊”放进去。', (c) => `${c.ju} 局，“甲子戊”放<b>${PALACE[c.ju]}</b>。`],
      ['看方向', '阳遁宫号加 1，9 后面接 1。阴遁宫号减 1，1 后面接 9。', (c) => `${DUN(c)}，宫号<b>${unit(c)}</b>。`],
      ['放其余八项', `依次放${YIQI.slice(1).join('、')}，一宫一项，中五也要放。`,
        (c) => `${YIQI.slice(1).map((item, i) => `${PALACE[fly(c.ju, (c.yang ? 1 : -1) * (i + 1))]}${item}`).join('，')}。`],
      ['中五抄一份到坤二', '把中五那一项再写一份到坤二，写在坤二自己那一项的下面。中五原来的不擦掉。',
        (c) => `中五的“${c.earth[5]}”抄到坤二，坤二变成两行：“${c.earth[2]}”和“${c.earth[5]}”。`],
    ],
    got: () => '地盘，也就是每宫加号右边的内容',
  },
  {
    name: '找旬首宫和时干宫', way: '',
    one: '在地盘上找出两个宫：时柱的旬首在哪一宫，时柱的天干在哪一宫。',
    need: () => '第 1 步的时柱，第 3 步的地盘',
    subs: [
      ['查旬首', '在旬首表里找到时柱，它那一行的行首就是旬首。', (c) => `${c.hour}在“${c.xun}”那一行，旬首是<b>${c.xun}</b>。`],
      ['找旬首宫', '旬首在地盘的哪一宫，那一宫就是旬首宫。', (c) => `地盘的“${c.xun}”在${PALACE[c.lead]}，旬首宫是<b>${PALACE[c.lead]}</b>。`],
      ['找时干宫', '时柱的第一个字叫时干。地盘上哪一项的<b>最后一个字</b>和时干相同，它所在的宫就是时干宫。时干是甲时例外：地盘上没有单独的甲，时干宫就是旬首宫。',
        (c) => (isJia(c) ? `时干是甲，时干宫就是旬首宫，也是<b>${PALACE[c.target]}</b>。`
          : `时干是${c.hour[0]}，地盘的“${c.earth[c.target]}”在${PALACE[c.target]}，时干宫是<b>${PALACE[c.target]}</b>。`)],
    ],
    five: '只认原来的位置，不看抄到坤二的那一份。所以旬首宫、时干宫都可能是中五。',
    got: (c) => `旬首宫${PALACE[c.lead]}，时干宫${PALACE[c.target]}`,
  },
  {
    name: '排天盘', way: 'zhuan',
    one: '把外圈八个宫的地盘整圈转过去，让旬首宫的内容正好转到时干宫。',
    need: () => '第 3 步的地盘，第 4 步的旬首宫和时干宫',
    subs: [
      ['搬第一份', '把旬首宫的地盘，写到时干宫的加号左边。',
        (c) => `${PALACE[lodge(c.lead)]}的“${c.plate(lodge(c.lead)).join('、')}”，写到<b>${PALACE[lodge(c.target)]}</b>。`],
      ['搬其余七份', '取的宫和放的宫，各自顺时针走一宫，再搬一份，直到八个宫搬完。阳遁阴遁都是顺时针。',
        (c) => `${ringWalk(lodge(c.lead)).slice(1).map((from, i) => `${PALACE[from]}搬到${PALACE[turn(lodge(c.target), i + 1)]}`).join('，')}。`],
      ['坤二两行一起搬', '坤二的地盘有两行，搬到哪一宫都是两行一起。',
        (c) => `“${c.plate(2).join('、')}”一起搬到<b>${PALACE[turn(lodge(c.target), RING.indexOf(2) - RING.indexOf(lodge(c.lead)))]}</b>。`],
    ],
    five: '旬首宫是中五，就从坤二取。时干宫是中五，就放到坤二。中五自己没有天盘。',
    got: () => '天盘，也就是外圈每宫加号左边的内容',
  },
  {
    name: '排八神', way: 'zhuan',
    one: '值符放在时干宫，其余七神沿外圈排开，阳遁顺时针，阴遁逆时针。',
    need: () => '第 2 步的阳遁或阴遁，第 4 步的时干宫',
    subs: [
      ['放值符', '“值符”放在时干宫。', (c) => `值符放<b>${PALACE[lodge(c.target)]}</b>。`],
      ['看方向', '阳遁顺时针，阴遁逆时针。三个“转”的步骤里，只有这一步分阴阳。', (c) => `${DUN(c)}，<b>${c.yang ? '顺' : '逆'}时针</b>。`],
      ['放其余七神', `依次放${GODS.slice(1).join('、')}，一宫一个。`,
        (c) => `${GODS.slice(1).map((god, i) => `${PALACE[turn(lodge(c.target), (c.yang ? 1 : -1) * (i + 1))]}${god}`).join('，')}。`],
    ],
    five: '时干宫是中五，值符就放坤二。中五没有八神。',
    got: () => '外圈八宫的八神',
  },
  {
    name: '排九星', way: 'fei',
    one: '把旬首宫的本位星放到时干宫，其余八星按宫号加 1 接着放，阳遁阴遁都一样。',
    need: () => '第 4 步的旬首宫和时干宫，<a href="#fixed">固定不变的配置</a>里的本位星',
    subs: [
      ['认出值符星', '旬首宫的本位星，叫值符星。', (c) => `旬首宫${PALACE[c.lead]}的本位星是<b>${c.star}</b>。`],
      ['放值符星', '把它放到时干宫。', (c) => `${c.star}放<b>${PALACE[c.target]}</b>。`],
      ['放其余八星', `宫号每次加 1，9 后面接 1。星按${STAR_OF.slice(1).join('、')}的次序接着放，天英后面接天蓬。`,
        (c) => `${Array.from({ length: 8 }, (_, i) => fly(c.target, i + 1)).map((p) => `${PALACE[p]}${c.stars[p]}`).join('，')}。`],
    ],
    five: '照常放一颗星。时干宫是中五，值符星就放中五，<b>不</b>改放坤二。',
    got: () => '九个宫的九星',
  },
  {
    name: '找值使宫', way: 'fei',
    one: '从旬首宫出发，按宫号走几步，停在哪一宫，值使门就放哪一宫。',
    need: () => '第 1 步的时柱，第 2 步的阳遁或阴遁，第 4 步的旬首宫，<a href="#fixed">固定不变的配置</a>里的本位门',
    subs: [
      ['认出值使门', '旬首宫的本位门，叫值使门。旬首宫是中五时没有本位门，固定用死门。',
        (c) => (c.lead === 5 ? '旬首宫是中五，值使门固定用<b>死</b>门。' : `旬首宫${PALACE[c.lead]}的本位门是<b>${c.door}</b>门。`)],
      ['看走几步', '看时柱的第一个字：甲 0 步，乙 1 步，丙 2 步，丁 3 步，戊 4 步，己 5 步，庚 6 步，辛 7 步，壬 8 步，癸 9 步。', (c) => `${c.hour}的第一个字是${c.hour[0]}，走 <b>${c.elapsed}</b> 步。`],
      ['从旬首宫走过去', '阳遁每步宫号加 1，阴遁每步宫号减 1。站在旬首宫不动算 0 步。',
        (c) => (c.elapsed ? `${DUN(c)}，宫号${unit(c)}：从${PALACE[c.lead]}出发，${c.path.slice(1).map((n, i) => `第 ${i + 1} 步${PALACE[n]}`).join('，')}。` : `0 步，就停在${PALACE[c.lead]}。`)],
      ['定值使宫', '停在哪一宫，哪一宫就是值使宫。只有正好停在中五时，才改用坤二。', (c) => `停在${lodgedName(c.landing)}。值使宫是<b>${PALACE[c.zhishi]}</b>。`],
    ],
    five: '从中五出发，就从中五走；路过中五，也算一步。只有停在中五，才改用坤二。',
    got: (c) => `值使门是${c.door}门，值使宫是${PALACE[c.zhishi]}`,
  },
  {
    name: '排八门', way: 'zhuan',
    one: '值使门放在值使宫，其余七门沿外圈顺时针排开，阳遁阴遁都一样。',
    need: () => '第 8 步的值使门和值使宫',
    subs: [
      ['放值使门', '把值使门放到值使宫，旁边标“（使）”。', (c) => `${c.door}门放<b>${PALACE[c.zhishi]}</b>，写成“${c.door}（使）”。`],
      ['放其余七门', `沿外圈顺时针，一宫一门。门按${RING.map((p) => DOOR_OF[p]).join('、')}的次序接着放，开后面接休。`,
        (c) => `${ringWalk(c.zhishi).slice(1).map((p) => `${PALACE[p]}${c.doors[p]}`).join('，')}。`],
    ],
    five: '中五不放门。',
    got: () => '外圈八宫的八门。到这里，整张盘就排好了',
  },
]

const subSteps = (c, n, label, rules) => `<ol class="subs">${STEPS[n - 1].subs.map(([title, how, eg], i) =>
  `<li><span class="sn">${n}.${i + 1}</span><div><b>${title}</b>${rules ? `<p>${how}</p>` : ''}<p class="eg"><i>${label}</i>${eg(c)}</p></div></li>`).join('')}</ol>`

if (typeof module !== 'undefined') module.exports = { STEPS, subSteps }
