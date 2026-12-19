// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package ink.lfen.qmdj

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedWriter
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.URI
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

internal class Engine(
    context: Context,
    private val interaction: Interaction,
    private val onReady: (String) -> Unit,
    private val onExit: () -> Unit
) {
    private val app = context.applicationContext
    private val updates = Updates(app)
    private val network = app.getSystemService(ConnectivityManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val workers = Executors.newFixedThreadPool(3)
    @Volatile private var stopped = false
    @Volatile private var child: Process? = null
    private var pipe: BufferedWriter? = null
    private val changes = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = changed()
        override fun onLost(network: Network) = changed()
        override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) = changed()
        private fun changed() {
            if (!stopped) runCatching { send(JSONObject().put("op", "network")) }
        }
    }

    fun visibilityChanged() {
        // 生命周期回调不能在主线程等待管道。
        if (!stopped) runCatching {
            workers.execute { runCatching { send(JSONObject().put("op", "visibility")) } }
        }
    }

    fun start() {
        Thread({
            try {
                val binary = File(app.applicationInfo.nativeLibraryDir, "libqmdj.so")
                val process = ProcessBuilder(binary.absolutePath)
                    .directory(app.noBackupFilesDir)
                    .apply {
                        environment()["HOME"] = app.noBackupFilesDir.absolutePath
                        environment()["TMPDIR"] = app.cacheDir.absolutePath
                    }.start()
                child = process
                if (stopped) return@Thread
                synchronized(this) { pipe = process.outputStream.bufferedWriter() }
                network.registerDefaultNetworkCallback(changes)
                // 诊断流不能混入包含登录数据的管道，也不写入系统日志。
                Thread({ runCatching { process.errorStream.use { stream ->
                    val scratch = ByteArray(4096)
                    while (stream.read(scratch) >= 0) Unit
                } } }, "engine-stderr").start()
                process.inputStream.bufferedReader().useLines { lines ->
                    for (line in lines) {
                        val request = JSONObject(line)
                        when (request.getString("op")) {
                            "resolve", "proxy", "verifyPackage", "install" -> workers.execute { respond(request) }
                            else -> respond(request)
                        }
                    }
                }
            } catch (_: Exception) {
                // 进程和管道异常统一交给界面处理，原始异常可能包含本机信息。
            } finally {
                runCatching { network.unregisterNetworkCallback(changes) }
                workers.shutdownNow()
                child?.let {
                    it.destroy()
                    if (!it.waitFor(2, TimeUnit.SECONDS)) it.destroyForcibly()
                }
                main.post { if (!stopped) onExit() }
            }
        }, "qmdj-engine").start()
    }

    fun stop() {
        stopped = true
        child?.destroy()
    }

    @Synchronized
    private fun send(reply: JSONObject) {
        pipe?.apply { write(reply.toString()); newLine(); flush() }
    }

    private fun respond(request: JSONObject) {
        val reply = JSONObject().put("id", request.getLong("id"))
        val value = request.optString("value")
        try {
            when (request.getString("op")) {
                "load" -> {
                    val data = AccountStore(app, value).load()
                    try {
                        reply.put("data", Base64.encodeToString(data, Base64.NO_WRAP))
                    } finally {
                        data.fill(0)
                    }
                }
                "save" -> {
                    val data = Base64.decode(request.getString("data"), Base64.NO_WRAP)
                    try { AccountStore(app, value).save(data) } finally { data.fill(0) }
                }
                "clear" -> AccountStore(app, value).clear()
                "activity" -> {
                    reply.put("foreground", interaction.foreground)
                    interaction.lastTouch?.let { reply.put("idle_ms", SystemClock.elapsedRealtime() - it) }
                }
                "verifyPackage" -> updates.verifyPackage(value)
                "install" -> updates.install(value)
                "notes" -> updates.notes(value)
                "openService", "openOfficial" -> {
                    val page = if (request.getString("op") == "openOfficial") {
                        require(value.isEmpty())
                        Uri.parse("https://qmdj.lfen.ink")
                    } else {
                        val port = value.toInt()
                        require(port in 1024..65535)
                        Uri.parse("http://127.0.0.1:$port/")
                    }
                    app.startActivity(Intent(Intent.ACTION_VIEW, page)
                        .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                "resolve" -> {
                    val addresses = network.activeNetwork?.getAllByName(value) ?: InetAddress.getAllByName(value)
                    reply.put("value", addresses.joinToString(" ") { it.hostAddress.orEmpty() })
                }
                "proxy" -> reply.put("value", proxy(value))
                "ready" -> main.post { if (!stopped) onReady(value) }
                else -> reply.put("failed", true)
            }
        } catch (_: Exception) {
            reply.put("failed", true)
        }
        try { send(reply) } catch (_: Exception) { child?.destroy() }
    }

    private fun proxy(origin: String): String {
        val proxy = ProxySelector.getDefault()?.select(URI(origin))?.firstOrNull() ?: return ""
        val server = proxy.address() as? InetSocketAddress ?: return ""
        val scheme = if (proxy.type() == Proxy.Type.SOCKS) "socks5" else "http"
        return URI(scheme, null, server.hostString, server.port, null, null, null).toASCIIString()
    }
}
