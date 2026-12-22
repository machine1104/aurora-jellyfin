package tv.aurora.app

import android.annotation.SuppressLint
import android.app.Activity
import android.Manifest
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.media.MediaCodecList
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException

/**
 * Hosts the shared Aurora web UI in a WebView and exposes a small bridge
 * (window.AuroraNative) for native playback, codec detection and discovery.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private val tv by lazy { isTv() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (!tv) {
            handheldWindow()
            // Without this the keyboard would shrink the page, and with it the whole interface (it scales with the window).
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN)
        }

        // Served from http://appassets.androidplatform.net so calls to an http://
        // Jellyfin server on the LAN are not blocked as mixed content.
        val assets = WebViewAssetLoader.Builder()
            .setHttpAllowed(true)
            .apply {
                if (!tv) addPathHandler("/downloads/", WebViewAssetLoader.InternalStoragePathHandler(this@MainActivity, Downloads.root(this@MainActivity)))
            }
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        // Lets the PC inspect the UI over the (already authorized) ADB link.
        WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this).apply {
            setBackgroundColor(0xFF000000.toInt())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            // The UI scales from a tiny root font size; don't let WebView clamp it.
            settings.minimumFontSize = 1
            settings.minimumLogicalFontSize = 1
            settings.textZoom = 100
            isFocusable = true
            isFocusableInTouchMode = true
            overScrollMode = View.OVER_SCROLL_NEVER
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    assets.shouldInterceptRequest(request.url)
            }
            addJavascriptInterface(Bridge(), "AuroraNative")
        }
        setContentView(web)
        web.requestFocus()

        Events.sink = { event, json -> emit(event, json) }
        if (!tv) Downloads.resumePending(applicationContext)
        web.loadUrl("http://appassets.androidplatform.net/web/index.html")
    }

    /** The system bars come back after leaving the app, a dialog or the keyboard. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !tv) hideSystemBars()
    }

    override fun onDestroy() {
        Events.sink = null
        web.destroy()
        super.onDestroy()
    }

    /** The TV remote's Back goes to the web app's own navigation stack. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP) {
                web.evaluateJavascript("window.__aurora && window.__aurora.back()", null)
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun emit(event: String, json: String) {
        val js = "window.__aurora && window.__aurora.onNative(${JSONObject.quote(event)}, ${JSONObject.quote(json)})"
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    inner class Bridge {
        @JavascriptInterface
        fun deviceName(): String = Settings.Global.getString(contentResolver, "device_name")
            ?: "${Build.MANUFACTURER} ${Build.MODEL}"

        @SuppressLint("HardwareIds")
        @JavascriptInterface
        fun deviceId(): String =
            "aurora-" + (Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "unknown")

        @JavascriptInterface
        fun codecs(): String {
            val mimes = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
                .filter { !it.isEncoder }
                .flatMap { it.supportedTypes.toList() }
                .map { it.lowercase() }
                .toSet()
            val video = mutableListOf<String>()
            if ("video/avc" in mimes) video += "h264"
            if ("video/hevc" in mimes) video += "hevc"
            if ("video/x-vnd.on2.vp9" in mimes) video += "vp9"
            if ("video/av01" in mimes) video += "av1"
            if ("video/mpeg2" in mimes) video += "mpeg2video"
            if ("video/mp4v-es" in mimes) video += "mpeg4"
            if ("video/x-vnd.on2.vp8" in mimes) video += "vp8"
            val audio = mutableListOf<String>()
            if ("audio/mp4a-latm" in mimes) audio += "aac"
            if ("audio/mpeg" in mimes) audio += "mp3"
            if ("audio/ac3" in mimes) audio += "ac3"
            if ("audio/eac3" in mimes) audio += "eac3"
            if ("audio/eac3-joc" in mimes) audio += "eac3"
            if ("audio/vnd.dts" in mimes) audio += "dts"
            if ("audio/vnd.dts.hd" in mimes) audio += "dts"
            if ("audio/true-hd" in mimes) audio += "truehd"
            if ("audio/opus" in mimes) audio += "opus"
            if ("audio/flac" in mimes) audio += "flac"
            if ("audio/vorbis" in mimes) audio += "vorbis"
            return JSONObject()
                .put("video", JSONArray(video.distinct()))
                .put("audio", JSONArray(audio.distinct()))
                .toString()
        }

        @JavascriptInterface
        fun play(json: String) {
            runOnUiThread {
                startActivity(Intent(this@MainActivity, PlayerActivity::class.java).putExtra(PlayerActivity.EXTRA_REQUEST, json))
            }
        }

        @JavascriptInterface
        fun discover() {
            Thread { emit("servers", discoverServers().toString()) }.start()
        }

        @JavascriptInterface
        fun isTv(): Boolean = tv

        @JavascriptInterface
        fun download(json: String) {
            // The notification with the progress needs a permission; the download works without it too.
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                runOnUiThread { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1) }
            Downloads.add(applicationContext, json)
        }

        @JavascriptInterface
        fun downloads(): String = Downloads.list(applicationContext)

        @JavascriptInterface
        fun downloadAction(key: String, action: String) = Downloads.action(applicationContext, key, action)

        @JavascriptInterface
        fun storage(): String = Downloads.storage(applicationContext)

        @JavascriptInterface
        fun setWifiOnly(on: Boolean) = Downloads.setWifiOnly(applicationContext, on)

        @JavascriptInterface
        fun exit() {
            runOnUiThread { finish() }
        }
    }

    /** Jellyfin answers a UDP broadcast on port 7359 with its address. */
    private fun discoverServers(): JSONArray {
        val found = JSONArray()
        val seen = mutableSetOf<String>()
        val wifi = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
        val lock = wifi.createMulticastLock("aurora-discovery").apply { setReferenceCounted(false); acquire() }
        try {
            DatagramSocket().use { socket ->
                socket.broadcast = true
                socket.soTimeout = 1500
                val msg = "Who is JellyfinServer?".toByteArray()
                socket.send(DatagramPacket(msg, msg.size, InetAddress.getByName("255.255.255.255"), 7359))
                val buf = ByteArray(4096)
                val deadline = System.currentTimeMillis() + 2500
                while (System.currentTimeMillis() < deadline) {
                    try {
                        val packet = DatagramPacket(buf, buf.size)
                        socket.receive(packet)
                        val obj = JSONObject(String(packet.data, 0, packet.length))
                        val address = obj.optString("Address")
                        if (address.isNotEmpty() && seen.add(address)) {
                            found.put(JSONObject().put("Address", address).put("Name", obj.optString("Name", "Jellyfin")))
                        }
                    } catch (_: SocketTimeoutException) {
                        break
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            lock.release()
        }
        return found
    }
}

/** Lets PlayerActivity send events back to the web app. */
object Events {
    var sink: ((String, String) -> Unit)? = null
    fun send(event: String, json: JSONObject) { sink?.invoke(event, json.toString()) }
}

/** Tablets and phones: either landscape side, and the system bars hidden (a swipe from the edge shows them). */
fun Activity.handheldWindow() {
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    if (Build.VERSION.SDK_INT >= 30) {
        window.setDecorFitsSystemWindows(false)
        window.attributes = window.attributes.apply { layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS }
    }
}

fun Activity.hideSystemBars() {
    if (Build.VERSION.SDK_INT >= 30) window.insetsController?.let {
        it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        it.hide(WindowInsets.Type.systemBars())
    } else {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }
}
