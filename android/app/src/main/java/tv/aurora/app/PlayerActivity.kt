package tv.aurora.app

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import org.json.JSONObject
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Full-screen ExoPlayer with the "Bold" controls: big title bottom-left, one bar segment per
 * chapter, labelled buttons (Audio e sottotitoli · Capitoli). Chapters and the track
 * panel open on demand.
 */
@OptIn(UnstableApi::class)
class PlayerActivity : Activity() {

    companion object { const val EXTRA_REQUEST = "request" }

    private data class Segment(val type: String, val startMs: Long, val endMs: Long)
    private data class Chapter(val name: String, val ms: Long)
    private data class Trick(val url: String, val w: Int, val h: Int, val cols: Int, val rows: Int, val count: Int, val interval: Long)

    private val AMBER = 0xFFFFCF7A.toInt()

    private lateinit var player: ExoPlayer
    private lateinit var playerView: PlayerView
    /** Tablets and phones: receives play / pause from the headphones, also when they are taken off the ears. */
    private var session: MediaSession? = null
    private lateinit var overlay: FrameLayout
    private lateinit var bottomBar: LinearLayout
    private lateinit var titleBlock: LinearLayout
    private lateinit var nowLine: TextView
    private lateinit var segBar: LinearLayout
    private val segFills = mutableListOf<View>()
    private val segBoxes = mutableListOf<FrameLayout>()
    private var segBounds = listOf<Pair<Long, Long>>()
    private lateinit var controlRow: LinearLayout
    private lateinit var timeText: TextView
    /** Big pause symbol over the picture while paused. */
    private lateinit var pauseBadge: FrameLayout
    private lateinit var pillTracks: LinearLayout
    private var pillChapters: LinearLayout? = null
    private var chaptersHeader: TextView? = null
    private var chapterScroll: HorizontalScrollView? = null
    private val chapterCards = mutableListOf<LinearLayout>()
    private val chapterThumbs = mutableListOf<ImageView>()
    private lateinit var sheet: FrameLayout
    private lateinit var audioList: LinearLayout
    private lateinit var subsList: LinearLayout
    private lateinit var skipButton: TextView
    /** "Next episode" card: picture, title and a bar that runs out with the credits. */
    private lateinit var nextCard: FrameLayout
    private lateinit var nextImage: ImageView
    private lateinit var nextEyebrow: TextView
    private lateinit var nextProgress: View
    private lateinit var nextPlay: FrameLayout
    private var nextShown = false
    private var nextDismissed = false
    /** "Skip intro / recap" works like the card: selected when it is the only thing on screen, Back closes it. */
    private var skipSegment: Segment? = null
    private var skipDismissed: Segment? = null
    /** "Skip" shows by itself for a few seconds, then only together with the controls. */
    private val SKIP_MS = 8000L
    private var skipSeen: Segment? = null
    /** Tracks to start with, as positions in the file's list (-1 = leave to the player); applied once the tracks are known. */
    private var startAudio = -1
    private var startText = -1
    private var audioCount = 0
    private var textCount = 0
    private var startTracksDone = false
    private var skipUntil = 0L
    /** On the next-episode card, "Hide" is selected instead of the card. */
    private var nextHideSel = false
    private lateinit var nextHide: TextView
    private var overlayShown = false
    private lateinit var trickBox: LinearLayout
    private lateinit var trickImage: ImageView
    private lateinit var trickTime: TextView

    private var trick: Trick? = null
    private val tiles = HashMap<Int, Bitmap>()
    private val loading = HashSet<Int>()
    private val io = Executors.newFixedThreadPool(2)
    private var chapterItems = listOf<Chapter>()
    private var titleText = ""
    private var subtitleText = ""
    /** Position being previewed while scrubbing with left/right (null = not scrubbing). */
    private var scrubPos: Long? = null

    private val ui = Handler(Looper.getMainLooper())
    private var segments = listOf<Segment>()
    private var nextTitle: String? = null
    private var finished = false
    private var lastReport = 0L
    private var hideAt = 0L

    /** Last used with a finger: shows the on-screen buttons. Any key of a remote or keyboard goes back to the TV way. */
    private var touch = false
    private lateinit var touchPlay: ImageView
    private lateinit var touchRow: LinearLayout
    private lateinit var touchClose: View

    private val hasChapters get() = chapterItems.size > 1

    /** On-screen texts, sent by the app from its language files (web/src/i18n); English if missing. */
    private var labels: JSONObject? = null
    private var uiLocale: Locale = Locale.ENGLISH
    private fun tr(key: String, fallback: String, vararg vars: Pair<String, Any>): String {
        var s = labels?.optString(key)?.takeIf { it.isNotEmpty() } ?: fallback
        for ((k, v) in vars) s = s.replace("{$k}", v.toString())
        return s
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val req = JSONObject(intent.getStringExtra(EXTRA_REQUEST) ?: "{}")

        segments = req.optJSONArray("segments")?.let { arr ->
            (0 until arr.length()).map { i ->
                val s = arr.getJSONObject(i)
                Segment(s.optString("type"), s.optLong("startMs"), s.optLong("endMs"))
            }
        } ?: emptyList()
        val tv = isTv()
        touch = !tv
        if (!tv) handheldWindow()
        labels = req.optJSONObject("labels")
        uiLocale = Locale.forLanguageTag(req.optString("lang").ifEmpty { "en" })
        nextTitle = req.optString("nextTitle").takeIf { it.isNotEmpty() }
        val nextImageUrl = req.optString("nextImage")
        chapterItems = req.optJSONArray("chapterItems")?.let { a ->
            (0 until a.length()).map { i -> a.getJSONObject(i).let { Chapter(it.optString("name").ifEmpty { tr("player.chapter", "Chapter {n}", "n" to i + 1) }, it.optLong("ms")) } }
        } ?: emptyList()
        startAudio = req.optInt("audioTrack", -1); audioCount = req.optInt("audioCount")
        startText = req.optInt("textTrack", -1); textCount = req.optInt("textCount")
        titleText = req.optString("title")
        subtitleText = req.optString("subtitle")
        req.optJSONObject("trickplay")?.let { t ->
            trick = Trick(t.getString("urlTemplate"), t.getInt("width"), t.getInt("height"), t.getInt("cols"), t.getInt("rows"), t.getInt("count"), t.getLong("interval"))
        }

        buildUi()
        refreshChapterThumbs()
        if (nextTitle != null && nextImageUrl.isNotEmpty()) io.execute { download(nextImageUrl)?.let { b -> ui.post { nextImage.setImageBitmap(b) } } }

        val renderers = DefaultRenderersFactory(this)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
            .setEnableDecoderFallback(true)
        player = ExoPlayer.Builder(this, renderers)
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
            .apply {
                // A downloaded title is read from the device.
                if (req.optBoolean("local")) setMediaSourceFactory(DefaultMediaSourceFactory(Downloads.playback(this@PlayerActivity)))
                if (!tv) {
                    // Calls and other apps pause the video, and so does unplugging the headphones.
                    setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
                    setHandleAudioBecomingNoisy(true)
                }
            }
            .build()
        playerView.player = player
        if (!tv) openSession()

        // Subtitles that Jellyfin delivers as separate files.
        val subConfigs = mutableListOf<MediaItem.SubtitleConfiguration>()
        var anySelected = false
        req.optJSONArray("subtitles")?.let { arr ->
            for (i in 0 until arr.length()) {
                val s = arr.getJSONObject(i)
                val selected = s.optBoolean("selected")
                anySelected = anySelected || selected
                subConfigs += MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.getString("url")))
                    .setMimeType(when (s.optString("mime")) {
                        "text/vtt" -> MimeTypes.TEXT_VTT
                        "text/x-ssa" -> MimeTypes.TEXT_SSA
                        else -> MimeTypes.APPLICATION_SUBRIP
                    })
                    .setLanguage(s.optString("language").ifEmpty { null })
                    .setLabel(s.optString("label"))
                    .setSelectionFlags(if (selected) C.SELECTION_FLAG_DEFAULT else 0)
                    .build()
            }
        }

        val params = player.trackSelectionParameters.buildUpon()
        val textLanguage = req.optString("textLanguage")
        when {
            req.optBoolean("textOff") -> params.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            textLanguage.isNotEmpty() -> params.setPreferredTextLanguage(textLanguage)
            anySelected -> params.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
        }
        player.trackSelectionParameters = params.build()

        player.setMediaItem(
            MediaItem.Builder().setUri(req.getString("url")).setSubtitleConfigurations(subConfigs).build(),
            req.optLong("startMs"),
        )
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) end(next = nextTitle != null)
            }
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying && !menuOpen()) hideAt = System.currentTimeMillis() + 700  // playing again: get out of the way
                report("progress")
            }
            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                showPauseBadge(!playWhenReady)
                updateSession()
                updateTouchUi()
                if (!playWhenReady) showOverlay() else if (menuOpen()) showOverlay()  // restart the auto-close countdown
            }
            override fun onTracksChanged(tracks: Tracks) { applyStartTracks() }
            override fun onPlayerError(error: PlaybackException) {
                Events.send("error", JSONObject().put("message", error.errorCodeName))
            }
        })
        player.prepare()
        player.playWhenReady = true
        playerView.requestFocus()
        // The next episode of a series starts clean, without the controls on top.
        if (req.optBoolean("quiet")) overlay.alpha = 0f else showOverlay()
        ui.post(tick)
    }

    /* ---------------- Headphones ---------------- */

    private fun openSession() {
        session = MediaSession(this, "Aurora").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() { if (!finished) player.play() }
                override fun onPause() { player.pause() }
                override fun onStop() { player.pause() }
            }, ui)
            isActive = true
        }
        updateSession()
    }

    /** Play / pause only: previous and next would lose the place in the film. */
    private fun updateSession() {
        val s = session ?: return
        val state = if (player.playWhenReady) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        s.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP)
            .setState(state, player.currentPosition, if (player.playWhenReady) 1f else 0f).build())
    }

    /* ---------------- UI ---------------- */

    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()

    private fun text(size: Float, color: Int = Color.WHITE, weight: String = "") = TextView(this).apply {
        setTextColor(color)
        setTextSize(TypedValue.COMPLEX_UNIT_DIP, size)
        if (weight.isNotEmpty()) typeface = Typeface.create(weight, Typeface.NORMAL)
    }

    private fun pill(bg: Int, radius: Float) = GradientDrawable().apply { setColor(bg); cornerRadius = dp(radius).toFloat() }

    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        playerView = PlayerView(this).apply {
            useController = false
            isFocusable = true  // "on the video": where focus rests when no button is selected
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            setShutterBackgroundColor(Color.BLACK)
            subtitleView?.setStyle(CaptionStyleCompat(Color.WHITE, Color.TRANSPARENT, Color.TRANSPARENT,
                CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW, Color.BLACK, Typeface.create("sans-serif-medium", Typeface.NORMAL)))
            subtitleView?.setFractionalTextSize(0.058f)
            subtitleView?.setBottomPaddingFraction(0.09f)
        }
        root.addView(playerView, FrameLayout.LayoutParams(-1, -1))

        overlay = FrameLayout(this).apply { clipChildren = false; clipToPadding = false }
        // Shade: dark on the left (behind the title) and at the bottom (behind the bar).
        overlay.addView(View(this).apply {
            background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(0xB8000000.toInt(), 0x33000000, 0))
        }, FrameLayout.LayoutParams(-1, -1))
        overlay.addView(View(this).apply {
            background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xE0000000.toInt(), 0x66000000, 0))
        }, FrameLayout.LayoutParams(-1, dp(280f), Gravity.BOTTOM))

        bottomBar = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; clipChildren = false; clipToPadding = false }

        // Title block: eyebrow, big uppercase title, episode + chapter line.
        titleBlock = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titleBlock.addView(text(11f, AMBER, "sans-serif-black").apply { text = tr("player.watching", "Now watching").uppercase(uiLocale); letterSpacing = 0.2f })
        titleBlock.addView(text(42f, weight = "sans-serif-black").apply {
            text = titleText.uppercase(uiLocale); maxLines = 2; ellipsize = TextUtils.TruncateAt.END
            letterSpacing = -0.02f; setLineSpacing(0f, 0.92f); setPadding(0, dp(4f), 0, 0)
        })
        nowLine = text(15f, 0xCCFFFFFF.toInt()).apply { setPadding(0, dp(8f), 0, 0) }
        titleBlock.addView(nowLine)
        bottomBar.addView(titleBlock, LinearLayout.LayoutParams(dp(560f), -2).apply { bottomMargin = dp(22f) })

        // Segmented bar (one segment per chapter, filled in once the duration is known).
        segBar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        bottomBar.addView(segBar, LinearLayout.LayoutParams(-1, dp(10f)))

        // Labelled buttons on the left, elapsed / remaining time on the right.
        controlRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; clipChildren = false; clipToPadding = false }
        timeText = text(14f, 0xD9FFFFFF.toInt())
        timeText.gravity = Gravity.END
        pillTracks = pillButton(ImageView(this).apply { setImageResource(R.drawable.ic_subs) }, text(12f, weight = "sans-serif-medium").apply { text = tr("player.audioSubs", "Audio and subtitles") }) { showSheet() }
        controlRow.addView(pillTracks)
        if (hasChapters) {
            pillChapters = pillButton(ImageView(this).apply { setImageResource(R.drawable.ic_list) }, text(12f, weight = "sans-serif-medium").apply { text = tr("player.chapters", "Chapters") }) { showChapters() }
            controlRow.addView(pillChapters)
        }
        controlRow.addView(timeText, LinearLayout.LayoutParams(0, -2, 1f))
        bottomBar.addView(controlRow, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(13f) })

        // Chapters: shown instead of the title and buttons, with ▼ or the Capitoli button.
        if (hasChapters) {
            chaptersHeader = text(15f, weight = "sans-serif-medium").apply { text = tr("player.chapters", "Chapters"); visibility = View.GONE; setPadding(0, dp(17f), 0, dp(4f)) }
            bottomBar.addView(chaptersHeader)
            val strip = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(dp(8f), dp(10f), dp(8f), dp(8f)); clipChildren = false; clipToPadding = false }
            for ((i, c) in chapterItems.withIndex()) strip.addView(chapterCard(i, c))
            chapterScroll = HorizontalScrollView(this).apply {
                isHorizontalScrollBarEnabled = false; clipToPadding = false; clipChildren = false; addView(strip); visibility = View.GONE
            }
            bottomBar.addView(chapterScroll, LinearLayout.LayoutParams(-1, -2).apply { leftMargin = -dp(8f); rightMargin = -dp(8f) })
        }
        overlay.addView(bottomBar, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { setMargins(dp(45f), 0, dp(45f), dp(40f)) })
        root.addView(overlay, FrameLayout.LayoutParams(-1, -1))

        pauseBadge = FrameLayout(this).apply {
            background = pill(0x8C000000.toInt(), 48f); alpha = 0f
            addView(ImageView(this@PlayerActivity).apply { setImageResource(R.drawable.ic_pause) }, FrameLayout.LayoutParams(dp(46f), dp(46f), Gravity.CENTER))
        }
        root.addView(pauseBadge, FrameLayout.LayoutParams(dp(96f), dp(96f), Gravity.CENTER))

        buildTouchControls(root)

        trickBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; visibility = View.GONE }
        trickImage = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = GradientDrawable().apply { setColor(0xFF1C1C22.toInt()); cornerRadius = dp(10f).toFloat(); setStroke(dp(2f), 0xE6FFFFFF.toInt()) }
            setPadding(dp(2f), dp(2f), dp(2f), dp(2f))
            clipToOutline = true
            elevation = dp(10f).toFloat()
        }
        trickTime = text(17f, weight = "sans-serif-black").apply { setShadowLayer(8f, 0f, 2f, Color.BLACK); setPadding(0, dp(6f), 0, 0) }
        trickBox.addView(trickImage, LinearLayout.LayoutParams(dp(200f), dp(113f)))
        trickBox.addView(trickTime)
        root.addView(trickBox, FrameLayout.LayoutParams(-2, -2))

        skipButton = text(14f, weight = "sans-serif-medium").apply {
            setPadding(dp(20f), dp(11f), dp(22f), dp(11f))
            visibility = View.GONE
            setOnClickListener { skipNow() }
        }
        root.addView(skipButton, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.END).apply { setMargins(0, 0, dp(45f), dp(40f)) })

        buildNextCard()
        root.addView(nextCard, FrameLayout.LayoutParams(dp(256f), dp(145f), Gravity.BOTTOM or Gravity.END).apply { setMargins(0, 0, dp(42f), dp(38f)) })

        // Audio e sottotitoli: a panel on the right with two columns.
        sheet = FrameLayout(this).apply { setBackgroundColor(0xEB0C0C10.toInt()); visibility = View.GONE; setPadding(dp(35f), dp(45f), dp(35f), dp(30f)) }
        val cols = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        audioList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        subsList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        for ((title, list) in listOf(tr("player.audio", "Audio").uppercase(uiLocale) to audioList, tr("player.subtitles", "Subtitles").uppercase(uiLocale) to subsList)) {
            val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            col.addView(text(11f, 0x80FFFFFF.toInt(), "sans-serif-medium").apply { text = title; letterSpacing = 0.14f; setPadding(dp(8f), 0, 0, dp(12f)) })
            col.addView(ScrollView(this).apply { isVerticalScrollBarEnabled = false; clipToPadding = false; addView(list) }, LinearLayout.LayoutParams(-1, -1))
            cols.addView(col, LinearLayout.LayoutParams(0, -1, 1f).apply { marginEnd = dp(20f) })
        }
        sheet.addView(cols, FrameLayout.LayoutParams(-1, -1))
        root.addView(sheet, FrameLayout.LayoutParams(dp(420f), -1, Gravity.END))

        setContentView(root)
    }

    /* ---------------- Finger ---------------- */

    private fun buildTouchControls(root: FrameLayout) {
        fun round(icon: Int, size: Float, inner: Float, onClick: () -> Unit) = FrameLayout(this).apply {
            background = pill(0x66000000, size / 2)
            addView(ImageView(this@PlayerActivity).apply { setImageResource(icon) }, FrameLayout.LayoutParams(dp(inner), dp(inner), Gravity.CENTER))
            setOnClickListener { onClick() }
        }
        val play = round(R.drawable.ic_pause, 84f, 42f) { togglePlay() }
        touchPlay = play.getChildAt(0) as ImageView
        touchRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; visibility = View.GONE
            addView(round(R.drawable.ic_replay, 60f, 30f) { jump(-10_000) }, LinearLayout.LayoutParams(dp(60f), dp(60f)))
            addView(play, LinearLayout.LayoutParams(dp(84f), dp(84f)).apply { marginStart = dp(48f); marginEnd = dp(48f) })
            addView(round(R.drawable.ic_forward, 60f, 30f) { jump(10_000) }, LinearLayout.LayoutParams(dp(60f), dp(60f)))
        }
        root.addView(touchRow, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        touchClose = round(R.drawable.ic_back, 48f, 28f) { stop() }.apply { visibility = View.GONE }
        root.addView(touchClose, FrameLayout.LayoutParams(dp(48f), dp(48f), Gravity.TOP or Gravity.START).apply { setMargins(dp(32f), dp(28f), 0, 0) })
    }

    private fun updateTouchUi() {
        val on = touch && overlayShown && sheet.visibility != View.VISIBLE
        touchRow.visibility = if (on && !chaptersOpen()) View.VISIBLE else View.GONE
        touchClose.visibility = if (on) View.VISIBLE else View.GONE
        touchPlay.setImageResource(if (player.playWhenReady) R.drawable.ic_pause else R.drawable.ic_play)
        pauseBadge.visibility = if (touch) View.GONE else View.VISIBLE
    }

    private fun jump(ms: Long) {
        val dur = player.duration.takeIf { it > 0 } ?: return
        val to = (player.currentPosition + ms).coerceIn(0, dur - 1000)
        player.seekTo(to)
        updateBar(to, dur)
        if (overlayShown) showOverlay()
    }

    private fun hit(v: View?, e: MotionEvent, grow: Float = 0f): Boolean {
        if (v == null || !v.isShown || v.width == 0) return false
        val at = IntArray(2); v.getLocationInWindow(at)
        val g = dp(grow)
        return e.x >= at[0] - g && e.x <= at[0] + v.width + g && e.y >= at[1] - g && e.y <= at[1] + v.height + g
    }

    /** What the finger went down on decides who gets the whole gesture. */
    private enum class Finger { NONE, BAR, VIEW, VIDEO }
    private var finger = Finger.NONE

    private val gestures by lazy {
        GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                when {
                    sheet.visibility == View.VISIBLE -> hideSheet()
                    chaptersOpen() -> leaveControls()
                    overlayShown -> hideOverlay()
                    else -> showOverlay()
                }
                return true
            }
            override fun onDoubleTap(e: MotionEvent): Boolean {
                val w = window.decorView.width
                when {
                    e.x < w * 0.35f -> { showOverlay(); jump(-10_000) }
                    e.x > w * 0.65f -> { showOverlay(); jump(10_000) }
                    else -> togglePlay()
                }
                return true
            }
        })
    }

    private fun scrubTo(x: Float) {
        val dur = player.duration.takeIf { it > 0 } ?: return
        val at = IntArray(2); segBar.getLocationInWindow(at)
        val to = (dur * ((x - at[0]) / segBar.width).coerceIn(0f, 1f)).toLong().coerceIn(0, dur - 1000)
        scrubPos = to
        showOverlay()
        updateScrubUi(to, dur)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        // The Magic Remote-style pointers of some TVs are mice: they keep working as before.
        if (event.getToolType(0) == MotionEvent.TOOL_TYPE_MOUSE) return super.dispatchTouchEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            touch = true
            val sheetOpen = sheet.visibility == View.VISIBLE
            finger = when {
                sheetOpen -> if (hit(sheet, event)) Finger.VIEW else Finger.VIDEO
                skipSegment != null && hit(skipButton, event) || nextShown && hit(nextCard, event) -> Finger.VIEW
                !overlayShown -> Finger.VIDEO
                hit(touchRow, event) || hit(touchClose, event, 10f) || hit(controlRow, event, 4f) && !hit(timeText, event) || hit(chapterScroll, event) -> Finger.VIEW
                hit(segBar, event, 22f) && player.duration > 0 -> Finger.BAR
                else -> Finger.VIDEO
            }
        }
        val done = event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL
        when (finger) {
            Finger.BAR -> if (!done) scrubTo(event.x) else { ui.removeCallbacks(commitScrub); commitScrub.run(); showOverlay() }
            Finger.VIEW -> { if (overlayShown) showOverlay(); return super.dispatchTouchEvent(event) }
            Finger.VIDEO -> gestures.onTouchEvent(event)
            Finger.NONE -> {}
        }
        if (done) finger = Finger.NONE
        return true
    }

    private fun buildNextCard() {
        nextCard = FrameLayout(this).apply { setOnClickListener { if (nextShown) end(next = true) }; setPadding(dp(3f), dp(3f), dp(3f), dp(3f)); visibility = View.GONE; alpha = 0f }
        val inner = FrameLayout(this).apply { background = pill(0xFF1A1A1F.toInt(), 11f); clipToOutline = true }
        nextImage = ImageView(this).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
        inner.addView(nextImage, FrameLayout.LayoutParams(-1, -1))
        inner.addView(View(this).apply {
            background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xF2000000.toInt(), 0x8C000000.toInt(), 0x00000000))
        }, FrameLayout.LayoutParams(-1, -1))
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(13f), 0, dp(58f), dp(14f)) }
        nextEyebrow = text(8.5f, AMBER, "sans-serif-black").apply { letterSpacing = 0.14f; maxLines = 1 }
        col.addView(nextEyebrow)
        col.addView(text(14f, weight = "sans-serif-medium").apply { text = nextTitle ?: ""; maxLines = 2; ellipsize = TextUtils.TruncateAt.END; setPadding(0, dp(2f), 0, 0) })
        inner.addView(col, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        nextPlay = FrameLayout(this).apply {
            background = pill(0x40FFFFFF, 17f)
            addView(ImageView(this@PlayerActivity).apply { setImageResource(R.drawable.ic_play) }, FrameLayout.LayoutParams(dp(17f), dp(17f), Gravity.CENTER))
        }
        inner.addView(nextPlay, FrameLayout.LayoutParams(dp(34f), dp(34f), Gravity.BOTTOM or Gravity.END).apply { setMargins(0, 0, dp(12f), dp(14f)) })
        nextHide = text(10f, weight = "sans-serif-medium").apply {
            text = tr("player.hide", "Hide")
            setPadding(dp(11f), dp(5f), dp(11f), dp(5f))
            setOnClickListener { dismissNext() }
        }
        inner.addView(nextHide, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.END).apply { setMargins(0, dp(10f), dp(10f), 0) })
        nextProgress = View(this).apply { setBackgroundColor(AMBER) }
        inner.addView(nextProgress, FrameLayout.LayoutParams(0, dp(3f), Gravity.BOTTOM or Gravity.START))
        nextCard.addView(inner, FrameLayout.LayoutParams(-1, -1))
    }

    /** The card is "selected" (OK plays the next episode) whenever it is the only thing on screen. */
    private fun nextSelected() = nextShown && !overlayShown && sheet.visibility != View.VISIBLE

    private fun skipSelected() = skipSegment != null && !overlayShown && sheet.visibility != View.VISIBLE

    private fun updateSkip(pos: Long) {
        val seg = activeSegment(pos)
        val now = System.currentTimeMillis()
        if (seg == null) skipDismissed = null
        if (seg != skipSeen || !player.isPlaying) { skipSeen = seg; skipUntil = now + SKIP_MS }
        skipSegment = seg?.takeIf { it != skipDismissed && !nextVisible(pos) && (overlayShown || now < skipUntil) }
        skipButton.visibility = if (skipSegment != null) View.VISIBLE else View.GONE
        if (skipSegment != null) styleSkip()
    }

    private fun styleSkip() {
        val on = skipSelected()
        skipButton.text = "▶▶  " + when (skipSegment?.type) { "Recap" -> tr("player.skipRecap", "Skip recap"); "Preview" -> tr("player.skipPreview", "Skip preview"); else -> tr("player.skipIntro", "Skip intro") }
        skipButton.background = pill(if (on) Color.WHITE else 0xE01E1E24.toInt(), 24f)
        skipButton.setTextColor(if (on) Color.BLACK else Color.WHITE)
        skipButton.animate().translationY(if (overlayShown) -dp(if (chaptersOpen()) 250f else 80f).toFloat() else 0f)
            .scaleX(if (on) 1.06f else 1f).scaleY(if (on) 1.06f else 1f).setDuration(220).start()
    }

    private fun skipNow() {
        val seg = skipSegment ?: return
        player.seekTo(seg.endMs)
        closeMenus(); hideOverlay()
        updateSkip(seg.endMs)
    }

    private fun dismissNext() { nextDismissed = true; updateNextCard(player.currentPosition, player.duration) }

    /** Hide the controls and leave the prompt (Salta / next episode) selected. */
    private fun selectPrompt() { skipUntil = System.currentTimeMillis() + SKIP_MS; closeMenus(); hideOverlay() }

    private fun updateNextCard(pos: Long, dur: Long) {
        val inRange = nextVisible(pos)
        if (!inRange) nextDismissed = false
        val show = inRange && !nextDismissed
        if (show != nextShown) {
            nextShown = show
            nextHideSel = false
            placeSubtitles()
            nextCard.animate().cancel()
            if (show) { nextCard.visibility = View.VISIBLE; nextCard.translationX = dp(40f).toFloat() }
            nextCard.animate().alpha(if (show) 1f else 0f).translationX(if (show) 0f else dp(40f).toFloat()).setDuration(280)
                .withEndAction { if (!nextShown) nextCard.visibility = View.GONE }.start()
        }
        if (!show) return
        val from = segments.firstOrNull { it.type == "Outro" }?.startMs ?: (dur - 20_000)
        val f = ((pos - from).toFloat() / (dur - from).coerceAtLeast(1)).coerceIn(0f, 1f)
        nextProgress.layoutParams = nextProgress.layoutParams.apply { width = ((nextCard.width - dp(6f)) * f).toInt() }
        nextEyebrow.text = tr("player.nextEpisode", "Next episode").uppercase(uiLocale) + " · " + clock((dur - pos).coerceAtLeast(0))
        styleNextCard()
    }

    private fun styleNextCard() {
        val sel = nextSelected()
        if (!sel) nextHideSel = false
        val on = sel && !nextHideSel
        nextHide.background = pill(if (nextHideSel) Color.WHITE else 0x99000000.toInt(), 15f)
        nextHide.setTextColor(if (nextHideSel) Color.BLACK else Color.WHITE)
        nextCard.background = if (on) pill(Color.WHITE, 14f) else null
        nextPlay.background = pill(if (on) Color.WHITE else 0x40FFFFFF, 17f)
        (nextPlay.getChildAt(0) as ImageView).setColorFilter(if (on) Color.BLACK else Color.WHITE)
        // Above the bar while the controls are up.
        nextCard.animate().translationY(if (overlayShown) -dp(if (chaptersOpen()) 250f else 80f).toFloat() else 0f)
            .scaleX(if (on) 1.04f else 1f).scaleY(if (on) 1.04f else 1f).setDuration(220).start()
    }

    /** Labelled button (icon + text), white when focused. */
    private fun pillButton(icon: ImageView, label: TextView, onClick: () -> Unit) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        isFocusable = true
        setPadding(dp(15f), dp(8f), dp(16f), dp(8f))
        background = pill(0x24FFFFFF, 20f)
        icon.setColorFilter(Color.WHITE)
        addView(icon, LinearLayout.LayoutParams(dp(15f), dp(15f)).apply { marginEnd = dp(7f) })
        addView(label)
        setOnClickListener { onClick() }
        setOnFocusChangeListener { v, f ->
            v.background = pill(if (f) Color.WHITE else 0x24FFFFFF, 20f)
            icon.setColorFilter(if (f) Color.BLACK else Color.WHITE)
            label.setTextColor(if (f) Color.BLACK else Color.WHITE)
            v.animate().scaleX(if (f) 1.08f else 1f).scaleY(if (f) 1.08f else 1f).setDuration(180).start()
            if (f) showOverlay()
        }
        layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(8f) }
    }

    private fun showPauseBadge(on: Boolean) {
        pauseBadge.scaleX = if (on) 0.8f else 1f; pauseBadge.scaleY = pauseBadge.scaleX
        pauseBadge.animate().alpha(if (on) 1f else 0f).scaleX(1f).scaleY(1f).setDuration(200).start()
    }

    private fun togglePlay() {
        if (player.playWhenReady) { player.pause(); showOverlay() }
        else { closeMenus(); player.play(); hideAt = System.currentTimeMillis() + 700 }
    }

    private fun chapterCard(index: Int, c: Chapter) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        isFocusable = true
        background = pill(0xFF1A1A1F.toInt(), 9f)
        clipToOutline = true
        val box = FrameLayout(this@PlayerActivity)
        val img = ImageView(this@PlayerActivity).apply { scaleType = ImageView.ScaleType.CENTER_CROP; setBackgroundColor(0xFF111114.toInt()) }
        box.addView(img, FrameLayout.LayoutParams(-1, -1))
        box.addView(text(32f, weight = "sans-serif-black").apply { text = "${index + 1}"; setShadowLayer(16f, 0f, 3f, 0x99000000.toInt()); setPadding(dp(8f), 0, 0, 0) },
            FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.START))
        addView(box, LinearLayout.LayoutParams(dp(180f), dp(101f)))
        val name = text(11f, weight = "sans-serif-medium").apply { text = c.name; maxLines = 1; ellipsize = TextUtils.TruncateAt.END; setPadding(dp(9f), dp(7f), dp(9f), 0) }
        val time = text(9f, 0x8CFFFFFF.toInt()).apply { text = clock(c.ms); setPadding(dp(9f), dp(1f), 0, dp(9f)) }
        addView(name, LinearLayout.LayoutParams(dp(180f), -2)); addView(time)
        setOnClickListener { player.seekTo(c.ms); leaveControls() }
        setOnFocusChangeListener { v, f ->
            v.background = pill(if (f) Color.WHITE else 0xFF1A1A1F.toInt(), 9f)
            name.setTextColor(if (f) Color.BLACK else Color.WHITE)
            time.setTextColor(if (f) 0x99000000.toInt() else 0x8CFFFFFF.toInt())
            v.animate().scaleX(if (f) 1.07f else 1f).scaleY(if (f) 1.07f else 1f).setDuration(180).start()
            if (f) showOverlay()
        }
        layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(12f) }
        chapterCards += this
        chapterThumbs += img
    }

    /** Fill chapter thumbnails from the trickplay sheets (downloaded on demand). */
    private fun refreshChapterThumbs() {
        val t = trick ?: return
        for ((i, c) in chapterItems.withIndex()) {
            val iv = chapterThumbs.getOrNull(i) ?: continue
            if (iv.drawable == null) thumbnail(t, c.ms + 1500)?.let { iv.setImageBitmap(it) }
        }
    }

    private fun currentChapter(pos: Long) = if (hasChapters) chapterItems.indexOfLast { pos >= it.ms }.coerceAtLeast(0) else -1

    /** Build the segments once the duration is known. */
    private fun buildSegments(dur: Long) {
        if (segBounds.isNotEmpty() || dur <= 0) return
        segBounds = if (hasChapters) chapterItems.mapIndexed { i, c -> (if (i == 0) 0L else c.ms) to (chapterItems.getOrNull(i + 1)?.ms ?: dur) }.filter { it.second > it.first }
        else listOf(0L to dur)
        for ((i, b) in segBounds.withIndex()) {
            val box = FrameLayout(this).apply { background = pill(0x38FFFFFF, 3f); clipToOutline = true }
            val fill = View(this).apply { background = pill(Color.WHITE, 3f) }
            box.addView(fill, FrameLayout.LayoutParams(0, -1))
            segBar.addView(box, LinearLayout.LayoutParams(0, dp(6f), (b.second - b.first).toFloat()).apply { if (i > 0) marginStart = dp(4f) })
            segBoxes += box; segFills += fill
        }
    }

    private var lastCur = -2
    private fun updateBar(pos: Long, dur: Long) {
        buildSegments(dur)
        val cur = if (hasChapters) segBounds.indexOfLast { pos >= it.first }.coerceAtLeast(0) else 0
        for ((i, b) in segBounds.withIndex()) {
            val box = segBoxes[i]
            val f = ((pos - b.first).toFloat() / (b.second - b.first)).coerceIn(0f, 1f)
            segFills[i].layoutParams = segFills[i].layoutParams.apply { width = (box.width * f).toInt() }
            segFills[i].requestLayout()
        }
        if (cur != lastCur) {
            lastCur = cur
            for ((i, box) in segBoxes.withIndex()) {
                val on = i == cur
                box.layoutParams = (box.layoutParams as LinearLayout.LayoutParams).apply { height = dp(if (on) 10f else 6f) }
                box.background = pill(0x38FFFFFF, if (on) 5f else 3f)
                segFills[i].background = if (on) GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(Color.WHITE, AMBER)).apply { cornerRadius = dp(5f).toFloat() }
                    else pill(Color.WHITE, 3f)
            }
        }
        val ci = currentChapter(pos)
        val chapterPart = if (ci >= 0) tr("player.chapter", "Chapter {n}", "n" to ci + 1) + " · " + chapterItems[ci].name else ""
        nowLine.text = listOf(subtitleText, chapterPart).filter { it.isNotEmpty() }.joinToString(" · ")
        timeText.text = clock(pos) + "  /  -" + clock((dur - pos).coerceAtLeast(0))
        for ((i, card) in chapterCards.withIndex()) card.alpha = if (i < ci && !card.isFocused) 0.6f else 1f
    }

    private fun inControls(): Boolean {
        var v: View? = currentFocus
        while (v != null) { if (v === bottomBar) return true; v = v.parent as? View }
        return false
    }

    private fun chaptersOpen() = chapterScroll?.visibility == View.VISIBLE

    private fun menuOpen() = sheet.visibility == View.VISIBLE || inControls() || chaptersOpen()

    /** Show the controls. While playing, they (and any open menu) close after a few idle seconds; paused, they stay. */
    private fun showOverlay() {
        overlayShown = true
        if (nextShown) styleNextCard()
        updateSkip(player.currentPosition)
        overlay.animate().alpha(1f).setDuration(200).start()
        placeSubtitles()
        hideAt = if (!player.playWhenReady) Long.MAX_VALUE else System.currentTimeMillis() + (if (menuOpen()) 6000 else 4000)
        updateTouchUi()
    }

    private fun hideOverlay() {
        overlayShown = false
        if (nextShown) styleNextCard()
        updateSkip(player.currentPosition)
        overlay.animate().alpha(0f).setDuration(400).start()
        placeSubtitles()
        updateTouchUi()
    }

    /** Subtitles move above whatever covers the bottom of the picture: controls, chapters or the next-episode card. */
    private fun placeSubtitles() {
        val lift = when { overlayShown -> if (chaptersOpen()) 300f else 230f; nextShown -> 150f; else -> 0f }
        var up = dp(lift)
        // With the finger's buttons in the middle: right above the title, clear of them.
        if (touch && overlayShown && !chaptersOpen() && titleBlock.height > 0) {
            val at = IntArray(2); titleBlock.getLocationInWindow(at)
            up = (playerView.height * 0.91f - at[1]).toInt() + dp(6f)
        }
        playerView.subtitleView?.animate()?.translationY(-up.toFloat())?.setDuration(250)?.start()
    }

    /** Back to the video: the remote's OK and arrows control playback again. */
    private fun leaveControls() {
        closeMenus()
        showOverlay()
    }

    private fun closeMenus() {
        sheet.visibility = View.GONE
        if (chaptersOpen()) setChaptersVisible(false)
        playerView.requestFocus()
    }

    private fun setChaptersVisible(on: Boolean) {
        chapterScroll?.visibility = if (on) View.VISIBLE else View.GONE
        chaptersHeader?.visibility = if (on) View.VISIBLE else View.GONE
        titleBlock.visibility = if (on) View.GONE else View.VISIBLE
        controlRow.visibility = if (on) View.GONE else View.VISIBLE
        updateTouchUi()
    }

    private fun showChapters() {
        if (!hasChapters) return
        setChaptersVisible(true)
        val cur = currentChapter(player.currentPosition)
        ui.post { chapterCards.getOrNull(cur)?.requestFocus() }
        showOverlay()
    }

    /* ---------------- Tracks ---------------- */

    private fun showSheet() {
        fillOptions(C.TRACK_TYPE_AUDIO, audioList)
        fillOptions(C.TRACK_TYPE_TEXT, subsList)
        sheet.visibility = View.VISIBLE
        sheet.translationX = dp(420f).toFloat()
        sheet.animate().translationX(0f).setDuration(300).start()
        showOverlay()
        ui.post { subsList.getChildAt(selectedIndex(C.TRACK_TYPE_TEXT))?.requestFocus() }
    }

    /** Arrows in the panel: ◀▶ jump between Audio and Sottotitoli (to the track in use), ▲▼ stay inside the column. */
    private fun sheetMove(event: KeyEvent): Boolean {
        val f = currentFocus ?: return false
        val list = f.parent as? LinearLayout ?: return false
        if (list !== audioList && list !== subsList) return false
        val i = list.indexOfChild(f)
        val target = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> if (list === subsList) audioList.getChildAt(selectedIndex(C.TRACK_TYPE_AUDIO)) else f
            KeyEvent.KEYCODE_DPAD_RIGHT -> if (list === audioList) subsList.getChildAt(selectedIndex(C.TRACK_TYPE_TEXT)) else f
            KeyEvent.KEYCODE_DPAD_UP -> list.getChildAt(i - 1) ?: f
            KeyEvent.KEYCODE_DPAD_DOWN -> list.getChildAt(i + 1) ?: f
            else -> return false
        }
        if (event.action == KeyEvent.ACTION_DOWN) target?.requestFocus()
        return true
    }

    /** A track was picked in the panel: save it right away (for this title and for its series). */
    private fun picked(kind: String) {
        ui.postDelayed({
            if (!finished) { Events.send("choice", withTracks(JSONObject().put("kind", kind))); report("progress") }
        }, 800)
        hideSheet()
    }

    private fun hideSheet() {
        sheet.visibility = View.GONE
        pillTracks.requestFocus()
        updateTouchUi()
    }

    /** Every track of a type in file order, as (group, index in group). */
    private fun tracksOf(type: Int) = player.currentTracks.groups.filter { it.type == type }.flatMap { g -> (0 until g.length).map { g to it } }

    /** Position of the track in use (-1 = none / subtitles off). */
    private fun usedTrack(type: Int): Int {
        if (player.trackSelectionParameters.disabledTrackTypes.contains(type)) return -1
        return tracksOf(type).indexOfFirst { (g, i) -> g.isTrackSelected(i) }
    }

    /** Start with the tracks Jellyfin remembers for this title (only if the file's list matches the server's). */
    private fun applyStartTracks() {
        if (startTracksDone || player.currentTracks.groups.isEmpty()) return
        startTracksDone = true
        val params = player.trackSelectionParameters.buildUpon()
        var change = false
        for ((type, want, count) in listOf(Triple(C.TRACK_TYPE_AUDIO, startAudio, audioCount), Triple(C.TRACK_TYPE_TEXT, startText, textCount))) {
            val all = tracksOf(type)
            if (want < 0 || all.size != count || want == usedTrack(type)) continue
            val (g, i) = all.getOrNull(want) ?: continue
            if (!g.isTrackSupported(i)) continue
            params.setTrackTypeDisabled(type, false).setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, i))
            change = true
        }
        if (change) player.trackSelectionParameters = params.build()
    }

    /** Tell the app which tracks are in use, so that the server remembers them. */
    private fun withTracks(o: JSONObject): JSONObject = if (!startTracksDone) o else o
        .put("audioTrack", usedTrack(C.TRACK_TYPE_AUDIO)).put("audioCount", tracksOf(C.TRACK_TYPE_AUDIO).size)
        .put("textTrack", usedTrack(C.TRACK_TYPE_TEXT)).put("textCount", tracksOf(C.TRACK_TYPE_TEXT).size)

    private fun selectedIndex(type: Int): Int {
        if (type == C.TRACK_TYPE_TEXT && player.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)) return 0
        val groups = player.currentTracks.groups.filter { it.type == type }
        var i = if (type == C.TRACK_TYPE_TEXT) 1 else 0
        for (g in groups) for (t in 0 until g.length) { if (!g.isTrackSupported(t)) continue; if (g.isTrackSelected(t)) return i; i++ }
        return 0
    }

    private fun label(group: Tracks.Group, index: Int): String {
        val f = group.getTrackFormat(index)
        val lang = f.language?.let { Locale.forLanguageTag(it).getDisplayLanguage(uiLocale).replaceFirstChar { c -> c.titlecase(uiLocale) } }
        val parts = listOfNotNull(f.label?.takeIf { it.isNotBlank() } ?: lang,
            f.sampleMimeType?.substringAfterLast('/')?.uppercase()?.takeIf { group.type == C.TRACK_TYPE_AUDIO },
            when (f.channelCount) { 6 -> "5.1"; 8 -> "7.1"; else -> null })
        return parts.joinToString(" · ").ifEmpty { tr("player.track", "Track {n}", "n" to index + 1) }
    }

    private fun option(label: String, on: Boolean, onClick: () -> Unit) = text(13f, if (on) Color.WHITE else 0xB3FFFFFF.toInt(), if (on) "sans-serif-medium" else "").apply {
        this.text = (if (on) "✓  " else "     ") + label
        isFocusable = true
        setPadding(dp(10f), dp(9f), dp(10f), dp(9f))
        setOnClickListener { onClick() }
        setOnFocusChangeListener { v, f ->
            v.background = if (f) pill(Color.WHITE, 8f) else null
            (v as TextView).setTextColor(if (f) Color.BLACK else if (on) Color.WHITE else 0xB3FFFFFF.toInt())
        }
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(2f) }
    }

    private fun fillOptions(type: Int, list: LinearLayout) {
        list.removeAllViews()
        val textDisabled = player.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)
        if (type == C.TRACK_TYPE_TEXT) {
            list.addView(option(tr("player.off", "Off"), textDisabled) {
                player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
                picked("sub")
            })
        }
        for (g in player.currentTracks.groups.filter { it.type == type }) {
            for (t in 0 until g.length) {
                if (!g.isTrackSupported(t)) continue
                val on = g.isTrackSelected(t) && !(type == C.TRACK_TYPE_TEXT && textDisabled)
                list.addView(option(label(g, t), on) {
                    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(type, false)
                        .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, t))
                        .build()
                    picked(if (type == C.TRACK_TYPE_AUDIO) "audio" else "sub")
                })
            }
        }
    }

    /* ---------------- Scrubbing with trickplay preview ---------------- */

    private val commitScrub = Runnable {
        scrubPos?.let { player.seekTo(it) }
        scrubPos = null
        trickBox.visibility = View.GONE
    }

    /** Left/right move a preview cursor (faster while held); the jump happens when you stop. */
    private fun scrub(sign: Int, repeat: Int) {
        val dur = player.duration.takeIf { it > 0 } ?: return
        val step = when { repeat > 30 -> 60_000L; repeat > 10 -> 30_000L; else -> 10_000L }
        val to = ((scrubPos ?: player.currentPosition) + sign * step).coerceIn(0, dur - 1000)
        scrubPos = to
        showOverlay()
        updateScrubUi(to, dur)
        ui.removeCallbacks(commitScrub)
        ui.postDelayed(commitScrub, 900)
    }

    private fun updateScrubUi(pos: Long, dur: Long) {
        updateBar(pos, dur)
        val ci = currentChapter(pos)
        trickTime.text = clock(pos) + (if (ci >= 0) "\n" + chapterItems[ci].name else "")
        trickTime.gravity = Gravity.CENTER_HORIZONTAL
        val t = trick
        trickImage.visibility = if (t != null) View.VISIBLE else View.GONE
        if (t != null) thumbnail(t, pos)?.let { trickImage.setImageBitmap(it) }
        trickBox.visibility = View.VISIBLE
        val loc = IntArray(2); segBar.getLocationInWindow(loc)
        trickBox.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED)
        val bw = trickBox.measuredWidth
        val x = (loc[0] + segBar.width * pos / dur - bw / 2).toInt().coerceIn(dp(24f), window.decorView.width - bw - dp(24f))
        trickBox.translationX = x.toFloat()
        trickBox.translationY = (loc[1] - trickBox.measuredHeight - dp(14f)).toFloat()
    }

    private fun thumbnail(t: Trick, pos: Long): Bitmap? {
        val idx = (pos / t.interval).toInt().coerceIn(0, t.count - 1)
        val per = t.cols * t.rows
        val tile = idx / per
        val within = idx % per
        val sheetBmp = tiles[tile]
        if (sheetBmp == null) {
            if (loading.add(tile)) io.execute {
                val b = download(t.url.replace("{tile}", tile.toString()))
                if (b == null) ui.post { loading.remove(tile) }
                if (b != null) ui.post {
                    if (tiles.size >= 4) tiles.keys.firstOrNull { it != tile }?.let { tiles.remove(it) }
                    tiles[tile] = b
                    refreshChapterThumbs()
                    val p = scrubPos
                    val d = player.duration
                    if (p != null && d > 0) updateScrubUi(p, d)
                }
            }
            return null
        }
        val col = within % t.cols
        val row = within / t.cols
        val w = sheetBmp.width / t.cols
        val h = sheetBmp.height / t.rows
        return try { Bitmap.createBitmap(sheetBmp, col * w, row * h, w, h) } catch (_: Exception) { null }
    }

    private fun download(url: String): Bitmap? = try {
        val opts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.RGB_565 }
        URL(url).openStream().use { BitmapFactory.decodeStream(it, null, opts) }
    } catch (_: Throwable) { null }

    /* ---------------- Segments / next episode ---------------- */

    private fun activeSegment(pos: Long) = segments.firstOrNull {
        (it.type == "Intro" || it.type == "Recap" || it.type == "Preview") && pos >= it.startMs && pos < it.endMs - 1000
    }

    private fun nextVisible(pos: Long): Boolean {
        if (nextTitle == null) return false
        val dur = player.duration.takeIf { it > 0 } ?: return false
        val outro = segments.firstOrNull { it.type == "Outro" }
        return if (outro != null) pos >= outro.startMs else dur - pos <= 20_000
    }

    private val tick = object : Runnable {
        override fun run() {
            if (finished) return
            val pos = player.currentPosition
            val dur = player.duration.takeIf { it > 0 } ?: 0
            if (scrubPos != null) { ui.postDelayed(this, 500); return }
            if (dur > 0) updateBar(pos, dur)

            updateSkip(pos)
            updateNextCard(pos, dur)

            if (System.currentTimeMillis() > hideAt && overlayShown) { closeMenus(); hideOverlay() }
            if (System.currentTimeMillis() - lastReport > 10_000) report("progress")
            ui.postDelayed(this, 500)
        }
    }

    private fun clock(ms: Long): String {
        val s = ms / 1000
        val h = s / 3600; val m = (s % 3600) / 60; val sec = s % 60
        return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) else String.format(Locale.ROOT, "%d:%02d", m, sec)
    }

    private fun report(event: String) {
        lastReport = System.currentTimeMillis()
        Events.send(event, withTracks(JSONObject().put("positionMs", player.currentPosition).put("paused", !player.isPlaying)))
    }

    private fun end(next: Boolean) {
        if (finished) return
        finished = true
        // Going on to the next episode from the credits counts as having finished this one.
        val at = if (next && player.duration > 0) player.duration else player.currentPosition
        Events.send("ended", withTracks(JSONObject().put("positionMs", at).put("next", next)))
        finish()
    }

    private fun stop() {
        if (finished) return
        finished = true
        Events.send("stopped", withTracks(JSONObject().put("positionMs", player.currentPosition)))
        finish()
    }

    /* ---------------- Remote ---------------- */

    // Video: OK pause/play, ◀▶ seek, ▼ shows the controls, ▼ again goes to the buttons under the bar.
    // Buttons: ◀▶ between them, OK presses, ▼ opens the chapters, ▲ back to the video.
    // Chapters: ◀▶ move, OK jumps there, ▲ back to the video.
    // Back undoes one step at a time (panel or chapters → controls → clean picture → next-episode card) and only then leaves.
    // Next-episode card: selected when the controls are hidden; ▲ from the controls goes to it, ▲ again to its "Hide".
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val sheetOpen = sheet.visibility == View.VISIBLE
        val controls = !sheetOpen && inControls()
        val onChapter = chapterCards.any { it.isFocused }
        if (touch && event.keyCode != KeyEvent.KEYCODE_BACK && !event.isSystem) { touch = false; updateTouchUi() }
        if (event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP) {
                when {
                    touch && !sheetOpen && !chaptersOpen() -> stop()   // with a finger, tapping the video hides the controls
                    sheetOpen -> hideSheet()
                    chaptersOpen() -> { setChaptersVisible(false); pillChapters?.requestFocus(); showOverlay() }
                    scrubPos != null -> { ui.removeCallbacks(commitScrub); scrubPos = null; trickBox.visibility = View.GONE }
                    overlayShown -> { closeMenus(); hideOverlay() }
                    nextShown -> dismissNext()
                    skipSegment != null -> { skipDismissed = skipSegment; updateSkip(player.currentPosition) }
                    else -> stop()
                }
            }
            return true
        }
        if (sheetOpen) {
            showOverlay()  // any key keeps the panel open
            if (sheetMove(event)) return true
            return super.dispatchKeyEvent(event)
        }
        if (controls) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                showOverlay()
                when (event.keyCode) {
                    KeyEvent.KEYCODE_DPAD_UP -> { if ((nextShown || skipSegment != null) && !onChapter) selectPrompt() else leaveControls(); return true }
                    KeyEvent.KEYCODE_DPAD_DOWN -> { if (!onChapter) showChapters(); return true }
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> { togglePlay(); return true }
                }
            }
            return super.dispatchKeyEvent(event)
        }
        if (event.action != KeyEvent.ACTION_DOWN) return true
        when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                if (event.repeatCount > 0) return true
                when {
                    nextSelected() && event.keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> if (nextHideSel) dismissNext() else end(next = true)
                    skipSelected() && event.keyCode != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> skipNow()
                    else -> togglePlay()
                }
            }
            KeyEvent.KEYCODE_MEDIA_PLAY -> { player.play(); hideAt = System.currentTimeMillis() + 700 }
            KeyEvent.KEYCODE_MEDIA_PAUSE -> player.pause()
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MEDIA_REWIND -> scrub(-1, event.repeatCount)
            KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> scrub(1, event.repeatCount)
            KeyEvent.KEYCODE_DPAD_DOWN -> when {
                nextSelected() && nextHideSel -> { nextHideSel = false; styleNextCard() }  // from "Hide" back to the card
                else -> { if (overlayShown) pillTracks.requestFocus(); showOverlay() }
            }
            KeyEvent.KEYCODE_DPAD_UP -> when {
                overlayShown && (nextShown || skipSegment != null) -> selectPrompt()
                nextSelected() -> { nextHideSel = true; styleNextCard() }
                else -> showOverlay()
            }
            KeyEvent.KEYCODE_MEDIA_STOP -> stop()
            else -> return super.dispatchKeyEvent(event)
        }
        return true
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !isTv()) hideSystemBars()
    }

    override fun onStop() {
        super.onStop()
        // Leaving with Home: report where we stopped.
        if (!finished && !isChangingConfigurations) { player.pause(); stop() }
    }

    override fun onDestroy() {
        ui.removeCallbacksAndMessages(null)
        io.shutdownNow()
        session?.release()
        player.release()
        super.onDestroy()
    }
}
