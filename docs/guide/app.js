// The try-it section: the same figures for any date.
{
  const NAMES = ['地盘', '找旬首宫和时干宫', '天盘', '八神', '九星', '找值使宫', '八门', '完成']
  const root = document.getElementById('app')
  const hours = Array.from({ length: 24 }, (_, h) =>
    `<option value="${h}">${h} 点，${BRANCHES[Math.floor((h + 1) / 2) % 12]}时</option>`).join('')
  root.innerHTML = `
    <div class="form">
      <label>公历日期<input type="date" id="day" min="1900-02-01" max="2100-12-31" value="2025-07-27"></label>
      <label>钟点<select id="hour">${hours}</select></label>
    </div>
    <p id="head" aria-live="polite"></p>
    <div class="tabs" role="group" aria-label="步骤">${NAMES.map((name, i) =>
      `<button type="button" data-step="${i + 1}">${i < 7 ? `${i + 1} ` : ''}${name}</button>`).join('')}</div>
    <div class="cols"><div id="say" aria-live="polite"></div><div id="fig"></div></div>`
  const $ = (id) => document.getElementById(id)
  let step = 1
  $('hour').value = 12
  const draw = () => {
    const [y, m, d] = $('day').value.split('-').map(Number)
    const valid = $('day').value && $('day').checkValidity()
    root.classList.toggle('bad', !valid)
    if (!valid) {
      $('head').textContent = '请选择 1900-02-01 到 2100-12-31 之间的日期。'
      return
    }
    const c = chart(pillars(YEARS, y, m, d, Number($('hour').value)))
    $('head').innerHTML = `${c.year}年 ${c.month}月 ${c.day}日 ${c.hour}时，${c.jieqi}，${c.yuan}，<b>${DUN(c)} ${c.ju} 局</b>`
    $('say').innerHTML = step < 8
      ? `<p>${narrate(c)[step - 1]}</p>`
      : `<p>旬首是${c.xun}。值符星是${c.star}，落${PALACE[c.target]}；值使门是${c.door}门，落${PALACE[c.zhishi]}。</p>`
    $('fig').innerHTML = stage(c, step)
    root.querySelectorAll('[data-step]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.step) === step))
  }
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-step]')
    if (button) { step = Number(button.dataset.step); draw() }
  })
  $('day').addEventListener('input', draw)
  $('hour').addEventListener('input', draw)
  draw()
}
