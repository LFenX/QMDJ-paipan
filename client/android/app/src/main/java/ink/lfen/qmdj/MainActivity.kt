package ink.lfen.qmdj

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher

internal class Interaction {
    @Volatile var foreground = false
    @Volatile var lastTouch: Long? = null
}

class MainActivity : Activity() {
    private val interaction = Interaction()
    private var resumed = false
    private lateinit var root: FrameLayout
    private val handler = Handler(Looper.getMainLooper())
    private var notice: AlertDialog? = null
    private var engine: Engine? = null
    private var browser: Browser? = null
    private var retried = false
    private var dark = false
    private val timeout = Runnable { failed() }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = FrameLayout(this)
        setContentView(root)
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            root.setOnApplyWindowInsetsListener { view, insets ->
                val types = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
                val padding = insets.getInsets(types)
                view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
                // 安全区已在原生容器内扣除，避免页面再为同一处系统栏留白。
                WindowInsets.CONSUMED
            }
            root.requestApplyInsets()
        }
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        theme(false)
        launch()
    }

    private fun launch() {
        message("正在打开奇门遁甲…", false)
        handler.postDelayed(timeout, 30000)
        engine = Engine(this, interaction, ::open, ::failed).also { it.start() }
    }

    private fun open(url: String) {
        if (!Regex("""http://127\.0\.0\.1:[0-9]{1,5}/#token=[A-Za-z0-9_-]{43}""").matches(url)) {
            failed()
            return
        }
        try {
            val page = Browser(this, url)
            browser = page
            root.addView(page.view, 0)
            page.open()
        } catch (_: Exception) {
            release()
            message("无法打开页面，请先更新安卓系统 WebView。", true)
        }
    }

    internal fun loaded() {
        handler.removeCallbacks(timeout)
        if (root.childCount > 1) root.removeViewAt(1)
        reportFullyDrawn()
        val major = WebView.getCurrentWebViewPackage()?.versionName?.substringBefore('.')?.toIntOrNull() ?: return
        val prefs = getSharedPreferences("webview", MODE_PRIVATE)
        if (major < 111 && !prefs.getBoolean("dismissed", false) && notice == null && !isFinishing) {
            notice = AlertDialog.Builder(this)
                .setMessage("请更新系统的 WebView，显示效果会更好")
                .setPositiveButton("知道了", null)
                .setOnDismissListener {
                    notice = null
                    prefs.edit().putBoolean("dismissed", true).apply()
                }.show()
        }
    }

    internal fun failed() {
        if (engine == null) return
        release()
        if (retried) {
            message("排盘引擎启动失败，请重试。", true)
        } else {
            retried = true
            launch()
        }
    }

    private fun message(text: String, retry: Boolean) {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            addView(TextView(context).apply {
                setText(text)
                textSize = 16f
                setTextColor(if (dark) Color.WHITE else Color.rgb(50, 48, 43))
                gravity = Gravity.CENTER
                setPadding(32, 32, 32, 32)
            })
            if (retry) addView(Button(context).apply {
                layoutParams = LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
                setText("重试")
                backgroundTintList = ColorStateList.valueOf(Color.rgb(180, 79, 48))
                setTextColor(Color.WHITE)
                setOnClickListener { retried = false; launch() }
            })
        }
        root.removeAllViews()
        root.addView(column)
    }

    @Suppress("DEPRECATION")
    internal fun theme(isDark: Boolean) {
        dark = isDark
        val color = if (dark) Color.rgb(38, 38, 36) else Color.rgb(250, 249, 245)
        root.setBackgroundColor(color)
        browser?.view?.setBackgroundColor(color)
        window.statusBarColor = color
        window.navigationBarColor = color
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (dark) 0 else bars, bars)
        } else {
            window.decorView.systemUiVisibility = if (dark) 0 else
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
    }

    private fun back() {
        browser?.back() ?: moveTaskToBack(true)
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onBackPressed() = back()

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == Browser.PICK) browser?.selected(if (resultCode == RESULT_OK) data?.data else null)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (interaction.foreground && event.actionMasked != MotionEvent.ACTION_CANCEL) {
            interaction.lastTouch = SystemClock.elapsedRealtime()
        }
        return super.dispatchTouchEvent(event)
    }

    private fun updateForeground(focused: Boolean) {
        // 分屏中两个窗口可能同时处于 resumed 状态，只有正在操作的窗口计时。
        val active = resumed && focused
        if (interaction.foreground == active) return
        interaction.foreground = active
        engine?.visibilityChanged()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        updateForeground(hasFocus)
    }

    override fun onPause() {
        resumed = false
        updateForeground(false)
        browser?.view?.onPause()
        if (browser != null) CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        updateForeground(hasWindowFocus())
        browser?.view?.onResume()
    }

    private fun release() {
        handler.removeCallbacks(timeout)
        engine?.stop()
        engine = null
        root.removeAllViews()
        browser?.close()
        browser = null
    }

    override fun onDestroy() {
        notice?.dismiss()
        release()
        super.onDestroy()
    }
}
