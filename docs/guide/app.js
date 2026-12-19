// One page at a time, with a table of contents that follows the reading position.
// Without scripts, and on paper, all pages follow one another.
{
  const html = document.documentElement
  const pages = [...document.querySelectorAll('.page')]
  const menu = document.getElementById('menu')
  const toggle = document.getElementById('toggle')
  const links = [...menu.querySelectorAll('a')]
  let page = pages[0]
  const open = (on) => { menu.classList.toggle('open', on); toggle.setAttribute('aria-expanded', on) }
  const mark = () => {
    const part = [...page.querySelectorAll('.part')].filter((p) => p.getBoundingClientRect().top < 140).at(-1)
    const atEnd = scrollY > 0 && scrollY + innerHeight >= html.scrollHeight - 2
    const id = ((atEnd && [...page.querySelectorAll('.part')].at(-1)) || part || page).id
    links.forEach((a) => {
      const now = a.hash === `#${id}`
      if (now && !a.hasAttribute('aria-current')) a.scrollIntoView({ block: 'nearest' })
      a.toggleAttribute('aria-current', now)
      a.classList.toggle('within', !now && a.hash === `#${page.id}`)
    })
  }
  const show = (id, focus) => {
    const target = document.getElementById(id)?.closest('.page, .part') ?? pages[0]
    page = target.closest('.page')
    pages.forEach((p) => p.classList.toggle('on', p === page))
    open(false)
    if (target === page) scrollTo(0, 0)
    else target.scrollIntoView()
    if (focus) target.querySelector('h1, h2').focus({ preventScroll: true })
    mark()
  }
  toggle.addEventListener('click', () => open(!menu.classList.contains('open')))
  addEventListener('scroll', mark, { passive: true })
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]')
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    try { history.pushState(null, '', link.hash) } catch { /* some embedded viewers refuse; paging still works */ }
    show(link.hash.slice(1), true)
  })
  addEventListener('popstate', () => show(location.hash.slice(1), true))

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
    <div class="cols"><div id="say" aria-live="polite"></div><div id="fig"></div></div>`
  const $ = (id) => document.getElementById(id)
  let step = 1
  const draw = () => {
    const valid = $('day').value && $('day').checkValidity() && $('time').value
    root.classList.toggle('bad', !valid)
    if (!valid) {
      $('head').textContent = '请选择 1900-02-01 到 2100-12-31 之间的日期，并填好时间。'
      $('today').hidden = true
      return
    }
    const [y, m, d] = $('day').value.split('-').map(Number)
    const [h, minute] = $('time').value.split(':').map(Number)
    const c = chart(pillars(YEARS, y, m, d, h, minute))
    $('head').innerHTML = `${c.year}年 ${c.month}月 ${c.day}日 ${c.hour}时，${c.jieqi}，${c.yuan}，<b>${DUN(c)} ${c.ju} 局</b>`
    $('today').hidden = !c.today
    if (c.today) $('today').textContent = `这一天 ${clock(c.today.clock)} 交${c.today.name}。${clock(c.today.clock)} 之前用${TERMS[(TERMS.indexOf(c.today.name) + 23) % 24]}，${clock(c.today.clock)} 起用${c.today.name}。`
    $('say').innerHTML = step < END
      ? `<p>${STEPS[step - 1].one}</p>${subSteps(c, step, '这次', false)}`
      : `<p>旬首是${c.xun}。值符星是${c.star}，在${PALACE[c.target]}；值使门是${c.door}门，在${PALACE[c.zhishi]}。</p>`
    $('fig').innerHTML = stage(c, step)
    root.querySelectorAll('[data-step]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.step) === step))
  }
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-step]')
    if (button) { step = Number(button.dataset.step); draw() }
  })
  $('day').addEventListener('input', draw)
  $('time').addEventListener('input', draw)
  draw()
}
