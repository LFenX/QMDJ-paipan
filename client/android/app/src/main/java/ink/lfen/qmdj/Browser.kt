// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package ink.lfen.qmdj

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.webkit.*
import java.io.ByteArrayInputStream

internal class Browser(private val owner: MainActivity, private val start: String) {
    private val authority = Uri.parse(start).encodedAuthority
    private var active = true
    private var selection: ValueCallback<Array<Uri>>? = null
    val view = WebView(owner)

    private fun internal(uri: Uri) = uri.scheme == "http" && uri.encodedAuthority == authority

    @SuppressLint("SetJavaScriptEnabled")
    fun open() {
        view.isSaveEnabled = false
        view.importantForAutofill = WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        with(view.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            if (Build.VERSION.SDK_INT >= 33) isAlgorithmicDarkeningAllowed = false
        }
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url
                if (internal(target)) return false
                if (active && request.isForMainFrame && request.hasGesture() &&
                    (target.scheme == "https" || target.scheme == "http") &&
                    !target.host.isNullOrBlank() && target.userInfo == null &&
                    !target.toString().contains(start.substringAfter("#token="))
                ) {
                    runCatching {
                        owner.startActivity(Intent(Intent.ACTION_VIEW, target).addCategory(Intent.CATEGORY_BROWSABLE))
                    }
                }
                return true
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (internal(request.url) || (!request.isForMainFrame && request.url.scheme == "data")) return null
                return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (!internal(Uri.parse(url))) view.stopLoading()
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (active && internal(Uri.parse(url))) view.evaluateJavascript(themeScript, null)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (active && request.isForMainFrame) owner.failed()
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (active) owner.failed()
                return true
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            // 不给网页暴露原生对象，也不转发控制台内容到系统日志。
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (active) when (message.message()) {
                    "qmdj-theme:dark" -> owner.theme(true)
                    "qmdj-theme:light" -> owner.theme(false)
                    "qmdj-ready" -> owner.loaded()
                }
                return true
            }

            override fun onShowFileChooser(
                webView: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                selected(null)
                selection = callback
                val intent = if (Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES)
                    else Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                try {
                    owner.startActivityForResult(intent.setType("image/*"), PICK)
                } catch (_: Exception) {
                    selected(null)
                }
                return true
            }
        }
        view.loadUrl(start)
    }

    fun selected(uri: Uri?) {
        // 只接受系统授予临时读取权限的图片，避免把应用私有路径返回给页面。
        val image = uri?.takeIf { it.scheme == "content" &&
            runCatching { owner.contentResolver.getType(it)?.startsWith("image/") == true }.getOrDefault(false)
        }
        selection?.onReceiveValue(image?.let { arrayOf(it) })
        selection = null
    }

    fun back() {
        view.evaluateJavascript(backScript) { handled ->
            if (active && handled != "true") {
                if (view.canGoBack()) view.goBack() else owner.moveTaskToBack(true)
            }
        }
    }

    fun close() {
        active = false
        selected(null)
        view.stopLoading()
        view.destroy()
    }

    companion object {
        const val PICK = 26
        private const val themeScript = """
            (function(){
                var root = document.documentElement;
                function apply(){ console.info('qmdj-theme:' + root.dataset.theme) }
                apply();
                new MutationObserver(apply).observe(root, {attributes:true,attributeFilter:['data-theme']});
                var page = document.getElementById('root');
                function ready(){
                    if(page && page.firstElementChild){
                        console.info('qmdj-ready');
                        return true;
                    }
                }
                if(page && !ready()){
                    var mount = new MutationObserver(function(){ if(ready()) mount.disconnect() });
                    mount.observe(page,{childList:true});
                }
            })()
        """
        private const val backScript = """
            (function(){
                if(!window.dispatchEvent(new CustomEvent('qmdj:back',{cancelable:true}))) return true;
                var dialog = document.querySelector('[role=dialog],dialog[open], [aria-modal=true]');
                if(dialog){
                    // API 开关的说明也包含“关闭”，返回键只能操作面板的关闭按钮。
                    var close = dialog.querySelector('button[aria-label^="关闭"]:not([role="switch"])');
                    if(close) close.click();
                    else document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
                    return true;
                }
                var combo = document.querySelector('[role=combobox][aria-expanded=true]');
                if(combo){
                    combo.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
                    return true;
                }
                var expanded = document.querySelector('button[aria-expanded=true]');
                if(expanded){ expanded.click(); return true }
                var tabs = document.querySelectorAll('.qm-tb-nav button');
                if(tabs.length>1 && tabs[0].getAttribute('aria-current')!=='page'){tabs[0].click();return true}
                var login = document.querySelector('.qm-auth-tabs button:first-child');
                if(login && login.getAttribute('aria-selected')==='false'){login.click();return true}
                return false;
            })()
        """
    }
}
