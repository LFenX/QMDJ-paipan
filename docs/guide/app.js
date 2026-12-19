// One page at a time, and one view of it at a time. Without scripts, and on paper, everything follows one another.
{
  const html = document.documentElement
  const pages = [...document.querySelectorAll('.page')]
  const menu = document.getElementById('menu')
  const toggle = document.getElementById('toggle')
  const title = document.title
  let page = null
  const open = (on) => { menu.classList.toggle('open', on); toggle.setAttribute('aria-expanded', on) }
  const current = (links, hash) => links.forEach((a) => {
    const now = a.hash === hash && a.pathname === location.pathname
    if (now) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  })
  const show = (id, focus) => {
    const target = document.getElementById(id)
    const before = page
    page = target?.closest('.page') ?? pages[0]
    pages.forEach((p) => p.classList.toggle('on', p === page))
    const panes = [...page.querySelectorAll('.pane')]
    const pane = target?.closest('.pane') ?? panes[0]
    panes.forEach((p) => p.classList.toggle('on', p === pane))
    current(page.querySelectorAll('.views a'), pane === panes[0] ? `#${page.id}` : `#${pane.id}`)
    const links = [...menu.querySelectorAll('a')]
    current(links, `#${page.id}`)
    links.find((a) => a.hasAttribute('aria-current'))?.scrollIntoView({ block: 'nearest' })
    document.title = page === pages[0] ? title : `${page.dataset.title} · ${title}`
    open(false)
    if (page === before) return
    scrollTo(0, 0)
    if (focus) page.querySelector('h1').focus({ preventScroll: true })
  }
  toggle.addEventListener('click', () => open(!menu.classList.contains('open')))
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]')
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    try { history.pushState(null, '', link.hash) } catch { /* some embedded viewers refuse; paging still works */ }
    show(link.hash.slice(1), true)
  })
  addEventListener('popstate', () => show(location.hash.slice(1), true))

  // The new words of a step: pick one to read it.
  document.querySelectorAll('.terms').forEach((box) => box.addEventListener('click', (event) => {
    const chosen = event.target.closest('[data-term]')
    if (!chosen) return
    box.querySelectorAll('[data-term]').forEach((b) => b.setAttribute('aria-pressed', b === chosen))
    box.querySelectorAll('.words > div').forEach((d, i) => d.classList.toggle('on', i === Number(chosen.dataset.term)))
  }))

  // One special case open at a time; all of them on paper.
  const cases = [...document.querySelectorAll('.case')]
  const shot = (c) => c.closest('.cases').querySelectorAll('.player')[[...c.parentNode.children].indexOf(c)].classList.toggle('shown', c.open)
  const rest = (chosen) => cases.filter((c) => c !== chosen && c.parentNode === chosen.parentNode)
  cases.forEach((c) => {
    c.open = c === c.parentNode.querySelector('.case')
    c.addEventListener('toggle', () => shot(c))
    shot(c)
    c.querySelector('summary').addEventListener('click', () => { if (!c.open) rest(c).forEach((other) => { other.open = false }) })
  })
  let kept = []
  addEventListener('beforeprint', () => { kept = cases.filter((c) => c.open); cases.forEach((c) => { c.open = true }) })
  addEventListener('afterprint', () => cases.forEach((c) => { c.open = kept.includes(c) }))

  const theme = document.getElementById('theme')
  const name = () => { theme.textContent = html.dataset.theme === 'dark' ? '浅色' : '深色'; theme.title = `切换到${theme.textContent}` }
  theme.addEventListener('click', () => {
    html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem('qmdj-guide-theme', html.dataset.theme) } catch { /* storage may be off */ }
    name()
  })
  name()
  show(location.hash.slice(1))
}

// The animations: one picture after another, forwards or backwards. Each plays through once by itself when it is in
// view, one at a time, because several can be on a wide screen together.
const PLAYERS = []
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const playNext = () => {
  if (!calm.matches && !PLAYERS.some((p) => p.playing())) PLAYERS.find((p) => p.waiting())?.start()
}
function mountPlayer(root, frames) {
  const live = document.createElement('div')
  live.className = 'live'
  live.innerHTML = `<p class="say" aria-live="polite"></p><div class="view"></div>
    <div class="rail"><i></i></div>
    <div class="ctl"><button type="button" data-act="back">后退</button><button type="button" data-act="play" class="play"></button><button type="button" data-act="on">前进</button>
    <button type="button" data-act="slow" aria-pressed="false">慢放</button><span class="count"></span></div>`
  root.prepend(live)
  root.classList.add('on')
  const $ = (name) => live.querySelector(name)
  const play = $('.play')
  let i = 0
  let timer = 0
  let slow = false
  let visible = false
  let finished = false // played through, or taken over by the reader
  const label = () => { play.textContent = timer ? '暂停' : i === frames.length - 1 ? '重播' : '播放' }
  const stop = () => { clearTimeout(timer); timer = 0; label() }
  const draw = (moving) => {
    const { say, svg: picture } = frames[i]
    $('.say').innerHTML = say
    $('.view').innerHTML = picture
    $('.rail i').style.width = `${((i + 1) / frames.length) * 100}%`
    live.classList.toggle('single', frames.length === 1)
    $('.count').textContent = `${i + 1} / ${frames.length}`
    $('[data-act=back]').disabled = i === 0
    $('[data-act=on]').disabled = i === frames.length - 1
    label()
    // With reduced motion nothing starts by itself; once the reader asks, the movement is the content.
    if (!moving) return
    const pace = slow ? 2 : 1
    $('.view').querySelectorAll('[data-fly]').forEach((item) => {
      const [x, y] = item.dataset.fly.split(' ')
      item.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }], { duration: 850 * pace, easing: 'cubic-bezier(.45, 0, .2, 1)' })
    })
    $('.view').querySelectorAll('[data-pop]').forEach((item) => item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500 * pace }))
  }
  // Long sentences stay longer.
  const wait = () => (1300 + $('.say').textContent.length * 70) * (slow ? 2 : 1)
  const next = () => {
    i++
    draw(true)
    if (i < frames.length - 1) return void (timer = setTimeout(next, wait()))
    stop()
    finished = true
    setTimeout(playNext, 1500)
  }
  const start = () => {
    if (frames.length === 1) return
    if (i === frames.length - 1) { i = 0; draw(false) }
    timer = setTimeout(next, wait())
    label()
  }
  live.addEventListener('click', (event) => {
    const act = event.target.closest('[data-act]')?.dataset.act
    if (!act) return
    finished = true
    if (act === 'play') {
      if (timer) return stop()
      PLAYERS.forEach((p) => p.stop())
      return start()
    }
    if (act === 'slow') {
      slow = !slow
      return event.target.setAttribute('aria-pressed', slow)
    }
    stop()
    const to = Math.min(Math.max(i + (act === 'on' ? 1 : -1), 0), frames.length - 1)
    i = to
    draw(act === 'on')
  })
  const self = {
    stop, start,
    playing: () => timer !== 0,
    waiting: () => visible && !finished,
    seen(now) {
      visible = now
      if (!now) stop()
      playNext()
    },
    load(more, autoplay) {
      stop()
      frames = more
      i = 0
      draw(false)
      if (autoplay && !calm.matches) start()
    },
  }
  draw(false)
  PLAYERS.push(self)
  return self
}
{
  const ready = new WeakMap()
  const watch = new IntersectionObserver((entries) => entries.forEach(({ target, intersectionRatio: ratio }) => {
    if (ratio > 0 && !ready.has(target)) ready.set(target, mountPlayer(target, framesOf(YEARS, target.dataset)))
    const player = ready.get(target)
    if (!player) return
    if (ratio >= 0.75) player.seen(true)
    else if (ratio < 0.2) player.seen(false)
  }), { threshold: [0, 0.01, 0.2, 0.75] })
  document.querySelectorAll('.player[data-step]').forEach((root) => watch.observe(root))
}

// The try-it page: the same nine steps for any time.
{
  const root = document.getElementById('app')
  const END = STEPS.length + 1
  root.innerHTML = `
    <div class="form">
      <label>公历日期<input type="date" id="day" min="1900-02-01" max="2100-12-31" value="2025-07-27"></label>
      <label>时间（北京时间）<input type="time" id="time" value="12:00"></label>
    </div>
    <p id="head" aria-live="polite"></p>
    <p id="today" class="warn" aria-live="polite"></p>
    <div class="tabs" role="group" aria-label="步骤">${[...STEPS.map((s) => s.name), '完成'].map((name, i) =>
      `<button type="button" data-step="${i + 1}">${i + 1 < END ? `${i + 1} ` : ''}${name}</button>`).join('')}</div>
    <div class="cols"><div id="say" aria-live="polite"></div><figure id="fig" class="player"></figure></div>`
  const $ = (id) => document.getElementById(id)
  let step = 1
  const player = mountPlayer($('fig'), [{ say: '', svg: '' }])
  const draw = (autoplay) => {
    const valid = $('day').value && $('day').checkValidity() && $('time').value
    root.classList.toggle('bad', !valid)
    if (!valid) {
      $('head').textContent = '请选择 1900-02-01 到 2100-12-31 之间的日期，并填好时间。'
      $('today').hidden = true
      player.stop()
      return
    }
    const [y, m, d] = $('day').value.split('-').map(Number)
    const [h, minute] = $('time').value.split(':').map(Number)
    const c = chart(pillars(YEARS, y, m, d, h, minute))
    $('head').innerHTML = `${c.year}年 ${c.month}月 ${c.day}日 ${c.hour}时，${c.jieqi}，${c.yuan}，<b>${juName(c)}</b>`
    $('today').hidden = !c.today
    if (c.today) $('today').textContent = `这一天 ${clock(c.today.clock)} 交${c.today.name}。${clock(c.today.clock)} 之前用${TERMS[(TERMS.indexOf(c.today.name) + 23) % 24]}，${clock(c.today.clock)} 起用${c.today.name}。`
    $('say').innerHTML = step < END
      ? `<p>${STEPS[step - 1].one}</p>${subSteps(c, step, '这次', false)}`
      : `<p>旬首是${c.xun}。值符星是${c.star}，在${PALACE[c.target]}；值使门是${c.door}门，在${PALACE[c.zhishi]}。</p>`
    player.load(step < END ? FRAMES[step](c) : [{ say: `${juName(c)}${c.hour}时，完整的盘。`, svg: fullBoard(c) }], autoplay)
    root.querySelectorAll('[data-step]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.step) === step))
  }
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-step]')
    if (button) { step = Number(button.dataset.step); draw(true) }
  })
  $('day').addEventListener('input', () => draw(false))
  $('time').addEventListener('input', () => draw(false))
  draw(false)
}
