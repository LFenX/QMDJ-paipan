/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */
/* Set data-theme before first paint so opening in dark mode never flashes white. */
;(function () {
  try {
    var root = document.documentElement
    var saved = localStorage.getItem('qmdj-theme')
    var theme =
      saved === 'light' || saved === 'dark'
        ? saved
        : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
    root.dataset.theme = theme
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#262624' : '#faf9f5')
  } catch (e) {}
})()
