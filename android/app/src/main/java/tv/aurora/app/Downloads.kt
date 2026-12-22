package tv.aurora.app

import android.app.Notification
import android.app.PendingIntent
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.annotation.OptIn
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.exoplayer.offline.DefaultDownloadIndex
import androidx.media3.exoplayer.offline.DefaultDownloaderFactory
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadNotificationHelper
import androidx.media3.exoplayer.offline.DownloadRequest
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Requirements
import androidx.media3.exoplayer.scheduler.Scheduler
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Android TV and Google TV: no touch, no downloads. */
fun Context.isTv(): Boolean =
    (getSystemService(Context.UI_MODE_SERVICE) as UiModeManager).currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
        packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)

/**
 * Titles kept on the device (tablets and phones). The video goes through Media3's download manager, which resumes
 * where it stopped; artwork, subtitles and scrubbing previews are plain files in a folder per title, next to
 * meta.json: what the web app asked for (web/src/offline.ts), returned to it as it is.
 */
@OptIn(UnstableApi::class)
object Downloads {
    const val CHANNEL = "downloads"
    private const val PAUSED = 1

    private data class Live(val state: String, val percent: Float, val bytes: Long)

    private var cache: SimpleCache? = null
    private var index: DefaultDownloadIndex? = null
    private var manager: DownloadManager? = null
    private val live = ConcurrentHashMap<String, Live>()
    private val files = Executors.newSingleThreadExecutor()
    private val ui = Handler(Looper.getMainLooper())
    private var cpu: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null
    private var ticking = false

    /** Not in backups: these files can be downloaded again. */
    fun root(c: Context) = File(c.noBackupFilesDir, "downloads").apply { mkdirs() }

    /** Keys come from the web app and become folder names. */
    private fun folder(c: Context, key: String): File {
        require(key.matches(Regex("[A-Za-z0-9_-]+")))
        return File(root(c), key)
    }

    @Synchronized
    private fun open(c: Context) {
        if (cache != null) return
        val db = StandaloneDatabaseProvider(c.applicationContext)
        cache = SimpleCache(File(c.noBackupFilesDir, "media"), NoOpCacheEvictor(), db)
        index = DefaultDownloadIndex(db)
    }

    private fun http() = DefaultHttpDataSource.Factory()
        .setAllowCrossProtocolRedirects(true)
        .setConnectTimeoutMs(15_000)
        .setReadTimeoutMs(120_000)   // a piece that is still being converted takes a while

    /** Reads stored titles; what isn't stored (subtitles, …) is read from where it is. */
    fun playback(c: Context): CacheDataSource.Factory {
        open(c)
        return CacheDataSource.Factory().setCache(cache!!).setCacheWriteDataSinkFactory(null)
            .setUpstreamDataSourceFactory(DefaultDataSource.Factory(c.applicationContext, http()))
    }

    /** Main thread only, like the manager itself. */
    fun manager(c: Context): DownloadManager {
        manager?.let { return it }
        val app = c.applicationContext
        open(app)
        val source = CacheDataSource.Factory().setCache(cache!!).setUpstreamDataSourceFactory(http())
            // Large files: fewer, bigger pieces on disk.
            .setCacheWriteDataSinkFactory(CacheDataSink.Factory().setCache(cache!!).setFragmentSize(64L * 1024 * 1024))
        val m = DownloadManager(app, index!!, DefaultDownloaderFactory(source, Executors.newSingleThreadExecutor()))
        m.maxParallelDownloads = 1
        m.minRetryCount = 12
        m.requirements = requirements(app)
        m.addListener(object : DownloadManager.Listener {
            override fun onInitialized(downloadManager: DownloadManager) = changed(app)
            override fun onDownloadChanged(downloadManager: DownloadManager, download: Download, finalException: Exception?) {
                if (download.isTerminalState) live.remove(download.request.id)
                changed(app)
            }
            override fun onDownloadRemoved(downloadManager: DownloadManager, download: Download) { live.remove(download.request.id); changed(app) }
            override fun onWaitingForRequirementsChanged(downloadManager: DownloadManager, waiting: Boolean) = changed(app)
        })
        manager = m
        return m
    }

    private fun changed(c: Context) {
        updateLive()
        val busy = manager?.currentDownloads.orEmpty().any { it.state == Download.STATE_DOWNLOADING }
        keepAwake(c, busy)
        Events.send("downloads", JSONObject())
        if (busy && !ticking) { ticking = true; ui.postDelayed(tick, 1000) }
    }

    private val tick = object : Runnable {
        override fun run() {
            updateLive()
            val o = JSONObject()
            for ((k, v) in live) o.put(k, JSONObject().put("state", v.state).put("percent", v.percent.toDouble()).put("bytes", v.bytes))
            Events.send("downloads", JSONObject().put("live", o))
            if (manager?.currentDownloads.orEmpty().any { it.state == Download.STATE_DOWNLOADING }) ui.postDelayed(this, 1000) else ticking = false
        }
    }

    private fun updateLive() {
        val m = manager ?: return
        for (d in m.currentDownloads) live[d.request.id] = Live(stateOf(d, m.isWaitingForRequirements), d.percentDownloaded.coerceAtLeast(0f), d.bytesDownloaded)
    }

    private fun stateOf(d: Download, waiting: Boolean) = when (d.state) {
        Download.STATE_COMPLETED -> "done"
        Download.STATE_FAILED -> "failed"
        Download.STATE_DOWNLOADING -> "downloading"
        Download.STATE_STOPPED -> "paused"
        Download.STATE_REMOVING -> "removing"
        else -> if (waiting) "waiting" else "queued"
    }

    @Suppress("DEPRECATION")
    private fun keepAwake(c: Context, on: Boolean) {
        if (cpu == null) {
            cpu = (c.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aurora:downloads").apply { setReferenceCounted(false) }
            wifi = (c.getSystemService(Context.WIFI_SERVICE) as WifiManager).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "aurora:downloads").apply { setReferenceCounted(false) }
        }
        if (on) { cpu?.acquire(6 * 3600_000L); wifi?.acquire() } else { cpu?.release(); wifi?.release() }
    }

    /* ---------------- Called by the web app (any thread) ---------------- */

    fun add(c: Context, json: String) {
        val o = JSONObject(json)
        val key = o.getString("key")
        val dir = folder(c, key).apply { mkdirs() }
        File(dir, "meta.json").writeText(json)
        val request = DownloadRequest.Builder(key, Uri.parse(o.getString("url")))
            .setMimeType(if (o.optBoolean("hls")) MimeTypes.APPLICATION_M3U8 else null)
            .setData(o.optString("title").toByteArray())
            .build()
        ui.post { DownloadService.sendAddDownload(c, DownloadsService::class.java, request, true) }
        fetchFiles(c, key)
    }

    fun action(c: Context, key: String, action: String) {
        open(c)
        when (action) {
            "pause" -> ui.post { DownloadService.sendSetStopReason(c, DownloadsService::class.java, key, PAUSED, false) }
            "resume" -> {
                val d = index!!.getDownload(key)
                ui.post {
                    // A failed one is added again: what it already has is kept.
                    if (d != null && d.state == Download.STATE_FAILED) DownloadService.sendAddDownload(c, DownloadsService::class.java, d.request, true)
                    else DownloadService.sendSetStopReason(c, DownloadsService::class.java, key, Download.STOP_REASON_NONE, true)
                }
                fetchFiles(c, key)
            }
            "remove" -> {
                File(folder(c, key), "meta.json").delete()   // gone from the list at once
                files.execute { folder(c, key).deleteRecursively() }
                ui.post { DownloadService.sendRemoveDownload(c, DownloadsService::class.java, key, false); Events.send("downloads", JSONObject()) }
            }
        }
    }

    /** Every stored title: what the web app asked for, plus how it is going. */
    fun list(c: Context): String {
        open(c)
        val states = HashMap<String, Download>()
        index!!.getDownloads().use { while (it.moveToNext()) states[it.download.request.id] = it.download }
        val out = JSONArray()
        for (dir in root(c).listFiles().orEmpty()) {
            val meta = try { JSONObject(File(dir, "meta.json").readText()) } catch (_: Exception) { continue }
            val d = states[dir.name]
            val l = live[dir.name]
            val state = l?.state ?: d?.let { stateOf(it, false) } ?: "queued"
            meta.put("state", if (state == "removing") "queued" else state)
                .put("percent", (l?.percent ?: d?.percentDownloaded ?: 0f).coerceAtLeast(0f).toDouble())
                .put("bytes", l?.bytes ?: d?.bytesDownloaded ?: 0L)
                .put("dir", dir.absolutePath)
                .put("files", JSONArray(dir.list().orEmpty().filter { it != "meta.json" && !it.endsWith(".part") }))
            out.put(meta)
        }
        return out.toString()
    }

    fun storage(c: Context): String = JSONObject().put("free", root(c).usableSpace).toString()

    private fun prefs(c: Context) = c.getSharedPreferences("downloads", Context.MODE_PRIVATE)
    private fun requirements(c: Context) =
        Requirements(if (prefs(c).getBoolean("wifiOnly", true)) Requirements.NETWORK_UNMETERED else Requirements.NETWORK)

    fun setWifiOnly(c: Context, on: Boolean) {
        prefs(c).edit().putBoolean("wifiOnly", on).apply()
        ui.post { manager?.requirements = requirements(c) }
    }

    /** At launch: go on with what was interrupted (app closed, tablet restarted) and get the small files still missing. */
    fun resumePending(c: Context) = files.execute {
        open(c)
        val pending = index!!.getDownloads(Download.STATE_QUEUED, Download.STATE_DOWNLOADING, Download.STATE_RESTARTING, Download.STATE_REMOVING).use { it.count > 0 }
        if (pending) ui.post { try { DownloadService.start(c, DownloadsService::class.java) } catch (_: IllegalStateException) { /* no longer in front */ } }
        for (dir in root(c).listFiles().orEmpty()) if (File(dir, "meta.json").exists()) fetchFiles(c, dir.name) else dir.deleteRecursively()
    }

    private fun fetchFiles(c: Context, key: String) = files.execute {
        val dir = folder(c, key)
        val assets = try { JSONObject(File(dir, "meta.json").readText()).optJSONArray("assets") } catch (_: Exception) { null } ?: return@execute
        var got = false
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            val to = File(dir, File(a.getString("name")).name)
            if (to.exists()) continue
            if (!File(dir, "meta.json").exists()) return@execute   // removed meanwhile
            try { fetch(a.getString("url"), to); got = true } catch (_: java.io.FileNotFoundException) { /* the server doesn't have it */ } catch (_: Exception) { break }
        }
        if (got) Events.send("downloads", JSONObject())
    }

    private fun fetch(url: String, to: File) {
        val con = URL(url).openConnection() as HttpURLConnection
        con.connectTimeout = 10_000; con.readTimeout = 60_000
        try {
            val part = File(to.path + ".part")
            con.inputStream.use { i -> part.outputStream().use { i.copyTo(it) } }
            part.renameTo(to)
        } finally { con.disconnect() }
    }
}

/** Keeps downloads going, with a notification, while the app is in the background. */
@OptIn(UnstableApi::class)
class DownloadsService : DownloadService(1, 1000L, Downloads.CHANNEL, R.string.downloads_channel, 0) {
    override fun getDownloadManager(): DownloadManager = Downloads.manager(this)
    override fun getScheduler(): Scheduler? = null
    override fun getForegroundNotification(downloads: MutableList<Download>, notMetRequirements: Int): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val title = downloads.firstOrNull { it.state == Download.STATE_DOWNLOADING }?.let { String(it.request.data) }
        return DownloadNotificationHelper(this, Downloads.CHANNEL)
            .buildProgressNotification(this, R.drawable.ic_download, open, title, downloads, notMetRequirements)
    }
}
