// 旧 WebView 缺少 globalThis，而且 fetch 发出的同源 POST 可能不带 Origin。
if (typeof globalThis === 'undefined') window.globalThis = window
// 旧 WebView 需要这些内建方法才能载入共享头像清单。
if (!Object.hasOwn) {
  Object.hasOwn = function (object, key) { return Object.prototype.hasOwnProperty.call(object, key) }
}
if (!Object.fromEntries) {
  Object.fromEntries = function (entries) {
    var result = {}
    for (var entry of entries) {
      Object.defineProperty(result, entry[0], {
        value: entry[1], enumerable: true, writable: true, configurable: true,
      })
    }
    return result
  }
}
if (!Array.prototype.flatMap) {
  Object.defineProperty(Array.prototype, 'flatMap', {
    configurable: true,
    writable: true,
    value: function (fn, receiver) {
      return this.reduce(function (rows, value, i, source) {
        var next = fn.call(receiver, value, i, source)
        if (Array.isArray(next)) next.forEach(function (part) { rows.push(part) })
        else rows.push(next)
        return rows
      }, [])
    },
  })
}
;(function () {
  // 网格也认识 gap，CSS.supports 不能判断它在弹性布局里是否生效。
  var probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;display:flex;flex-direction:column;row-gap:1px'
  probe.append(document.createElement('div'), document.createElement('div'))
  document.documentElement.appendChild(probe)
  if (!probe.offsetHeight) document.documentElement.classList.add('qm-no-flex-gap')
  probe.remove()

  if (!CSS.supports('width', '1cqw')) {
    // 保持和电脑版 --edge、--col 相同的宽高关系。
    function measure() {
      var root = document.documentElement
      var style = getComputedStyle(root)
      var gap = parseFloat(style.getPropertyValue('--gap')) || 24
      var chrome = parseFloat(style.getPropertyValue('--chrome')) || 270
      var edge = window.innerWidth - 2 * gap
      if (window.innerWidth >= 560) edge = Math.min(edge, window.innerHeight - chrome)
      var landscape = Math.min(window.innerWidth / 2 - 20, window.innerHeight - 56)
      root.style.setProperty('--legacy-land-edge', Math.max(1, landscape) + 'px')
      root.style.setProperty('--edge', Math.max(edge, 1) + 'px')
      root.style.setProperty('--col', Math.max(edge + 2 * gap, Math.min(window.innerWidth, 560)) + 'px')
    }
    window.addEventListener('resize', measure)
    document.addEventListener('DOMContentLoaded', measure)
  }
  var match = /Chrome\/(\d+)/.exec(navigator.userAgent)
  if (!match || Number(match[1]) >= 80) return
  var nativeFetch = window.fetch.bind(window)
  window.fetch = function (url, init) {
    if (typeof url !== 'string' || !url.startsWith('/api/') || !init || init.method !== 'POST') {
      return nativeFetch(url, init)
    }
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest()
      var signal = init.signal
      function abort() { xhr.abort() }
      function fail() { reject(new TypeError('本机请求失败')) }
      if (signal && signal.aborted) return fail()
      xhr.open('POST', url)
      new Headers(init.headers).forEach(function (value, key) { xhr.setRequestHeader(key, value) })
      if (signal) signal.addEventListener('abort', abort)
      xhr.onloadend = function () { if (signal) signal.removeEventListener('abort', abort) }
      xhr.onerror = xhr.onabort = xhr.ontimeout = fail
      xhr.onload = function () {
        if (xhr.responseURL !== new URL(url, location.href).href) return fail()
        var headers = new Headers()
        var retry = xhr.getResponseHeader('Retry-After')
        if (retry) headers.set('Retry-After', retry)
        resolve(new Response(xhr.responseText, {status: xhr.status, headers: headers}))
      }
      xhr.send(init.body)
    })
  }
})()
