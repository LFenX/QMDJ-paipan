/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */
/* Set data-theme before first paint from cookie so random localhost ports share the preference. */
;(function () {
  try {
    var root = document.documentElement
    var saved = null
    var parts = (document.cookie || '').split(';')
    for (var i = 0; i < parts.length; i++) {
      var item = parts[i].trim()
      if (item.indexOf('qmdj-theme=') === 0) {
        var value = item.slice('qmdj-theme='.length)
        if (value === 'light' || value === 'dark') {
          saved = value
          break
        }
      }
    }
    var theme =
      saved ||
      (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    root.dataset.theme = theme
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#262624' : '#faf9f5')
  } catch (e) {}
})()
