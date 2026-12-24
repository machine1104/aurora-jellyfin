import Hls from 'hls.js'
import { useEffect, useRef, useState } from 'preact/hooks'
import { episodeLabel, formatClock, landscapeUrl, TICKS_PER_MS } from '../api/jellyfin'
import { Icon } from '../components/Icon'
import { focusEl, focusFirst } from '../nav/focus'
import { isAndroid, isBackKey, native, onNative, type NativePlayRequest } from '../platform'
import { useApp } from '../store'
import { findDownload, isOffline, localFile, noteAudioPicked, notePosition } from '../offline'
import { parseVtt, pickedTrack, prepare, prepareLocal, rememberForSeries, reportBody, streamLabel, trickplay, trickStyle, vttUrl, type Cue, type PrepareOpts, type Prepared } from './playback'
import { remPx } from '../nav/focus'
import { locale, t, type TextKey } from '../i18n'

/** Texts the native Android TV player shows (its own copy of nothing: they come from i18n/). */
const NATIVE_LABELS: TextKey[] = ['player.watching', 'player.chapter', 'player.chapters', 'player.audioSubs', 'player.audio', 'player.subtitles',
  'player.off', 'player.track', 'player.skipIntro', 'player.skipRecap', 'player.skipPreview', 'player.nextEpisode', 'player.hide']

type NativeTracks = { audioTrack?: number; audioCount?: number; textTrack?: number; textCount?: number }
const isExternalSub = (s: { DeliveryMethod?: string; IsExternal?: boolean }) => s.DeliveryMethod === 'External' || !!s.IsExternal
/** Subtitles in the order the native player lists them: those inside the file, then the separate ones. */
const nativeSubs = (p: Prepared) => p.subtitleStreams.filter((s) => !isExternalSub(s)).concat(p.subtitleStreams.filter(isExternalSub))
/** The native player says which tracks are in use: note them, so the next report makes Jellyfin remember them. */
function noteTracks(p: Prepared, d: NativeTracks) {
  const subs = nativeSubs(p)
  if (d.audioTrack !== undefined && d.audioTrack >= 0 && d.audioCount === p.audioStreams.length) p.audioIndex = p.audioStreams[d.audioTrack].Index
  if (d.textTrack !== undefined && d.textCount === subs.length) p.subtitleIndex = d.textTrack < 0 ? -1 : subs[d.textTrack].Index
}

export function Player(props: { id: string; startMs?: number; fromStart?: boolean }) {
  return isAndroid ? <NativePlayer {...props} /> : <WebPlayer {...props} />
}

/* ======================================================================
 * Android TV: hand the stream to ExoPlayer in the native shell.
 * ==================================================================== */

function NativePlayer({ id, startMs = 0 }: { id: string; startMs?: number }) {
  const { api, settings, back, toast, session } = useApp()
  const [current, setCurrent] = useState<Prepared | null>(null)
  const prep = useRef<Prepared | null>(null)

  const localArt = (itemId: string) => {
    const d = findDownload(session, itemId)
    return d && d.files.includes('landscape.jpg') ? localFile(d, 'landscape.jpg') : undefined
  }
  /** Playback is over: tell the server; without it, what was watched on the device is sent later. */
  function finish(p: Prepared, ms: number) {
    const d = p.local
    if (d) notePosition(d, ms, true)
    if (d && isOffline()) return   // syncPositions() sends it when the server is back
    api.reportStop(reportBody(p, ms, false)).then((ok) => { if (ok && d) notePosition(d, ms, false) })
    if (!d) api.stopEncoding(p.playSessionId)
  }

  async function start(itemId: string, fromMs: number, quiet = false) {
    try {
      const stored = findDownload(session, itemId)
      const d = stored && stored.state === 'done' ? stored : undefined
      const p = d ? await prepareLocal(api, d, settings) : await prepare(api, itemId, settings, { startMs: fromMs })
      const subFile = (index: number) => d && d.subs.find((x) => x.index === index)?.file
      prep.current = p
      setCurrent(p)
      const subs = p.subtitleStreams
        .filter(isExternalSub)
        .map((s) => ({
          url: d ? localFile(d, subFile(s.Index)!) : api.absolute((s.DeliveryUrl || `/Videos/${p.item.Id}/${p.source.Id}/Subtitles/${s.Index}/0/Stream.srt`)),
          language: s.Language, label: streamLabel(s),
          mime: /\.vtt/i.test(s.DeliveryUrl || '') ? 'text/vtt' : /\.(ass|ssa)/i.test(s.DeliveryUrl || subFile(s.Index) || '') ? 'text/x-ssa' : 'application/x-subrip',
          selected: s.Index === p.subtitleIndex,
        }))
      const req: NativePlayRequest = {
        itemId: p.item.Id,
        url: p.url,
        local: !!d,
        title: p.item.Type === 'Episode' ? (p.item.SeriesName || p.item.Name) : p.item.Name,
        subtitle: p.item.Type === 'Episode' ? `${episodeLabel(p.item)} · ${p.item.Name}` : (p.item.ProductionYear ? String(p.item.ProductionYear) : ''),
        startMs: fromMs,
        subtitles: subs,
        textOff: (p.subtitleIndex ?? -1) < 0,
        textLanguage: !subs.some((s) => s.selected)
          ? p.subtitleStreams.find((s) => s.Index === p.subtitleIndex)?.Language
          : undefined,
        segments: p.segments.map((s) => ({ type: s.Type, startMs: s.StartTicks / TICKS_PER_MS, endMs: s.EndTicks / TICKS_PER_MS })),
        nextTitle: p.next && settings.autoplayNext ? `${episodeLabel(p.next)} · ${p.next.Name}` : undefined,
        nextImage: !p.next ? undefined : isOffline() ? localArt(p.next.Id) : landscapeUrl(api, p.next, 640),
        quiet,
        lang: locale(),
        labels: Object.fromEntries(NATIVE_LABELS.map((k) => [k, t(k)])),
        audioTrack: p.audioStreams.findIndex((s) => s.Index === p.audioIndex), audioCount: p.audioStreams.length,
        textTrack: nativeSubs(p).findIndex((s) => s.Index === p.subtitleIndex), textCount: p.subtitleStreams.length,
        chapterItems: (p.item.Chapters || []).map((c, i) => ({ name: c.Name || t('player.chapter', { n: i + 1 }), ms: Math.round(c.StartPositionTicks / TICKS_PER_MS) })),
      }
      if (d && d.trick && d.files.includes('trick-0.jpg')) req.trickplay = { ...d.trick, urlTemplate: localFile(d, 'trick-{tile}.jpg') }
      const tp = d ? null : trickplay(api, p)
      if (tp) req.trickplay = { urlTemplate: tp.tileUrl(0).replace("/0.jpg", "/{tile}.jpg"), width: tp.width, height: tp.height, cols: tp.cols, rows: tp.rows, count: tp.count, interval: tp.interval }
      if (!d || !isOffline()) api.reportStart(reportBody(p, fromMs, false))
      native!.play(JSON.stringify(req))
    } catch (e) {
      toast(t('player.unavailable'))
      back()
    }
  }

  useEffect(() => {
    start(id, startMs)
    const offs = [
      onNative('progress', (d: { positionMs: number; paused: boolean } & NativeTracks) => {
        if (prep.current) noteTracks(prep.current, d)
        if (prep.current?.local) notePosition(prep.current.local, d.positionMs, true)
        if (prep.current && !(prep.current.local && isOffline())) api.reportProgress(reportBody(prep.current, d.positionMs, d.paused, { EventName: 'timeupdate' }))
      }),
      // The user picked a track in the panel (not one applied by itself at the start).
      onNative('choice', (d: { kind: 'audio' | 'sub' } & NativeTracks) => {
        const p = prep.current
        if (!p) return
        noteTracks(p, d)
        rememberForSeries(api, p, d.kind)
        const audio = p.audioStreams.find((s) => s.Index === p.audioIndex)
        if (p.local && d.kind === 'audio' && audio) noteAudioPicked(p.local, pickedTrack(audio))
      }),
      onNative('stopped', (d: { positionMs: number } & NativeTracks) => {
        const p = prep.current
        if (p) noteTracks(p, d)
        if (p) finish(p, d.positionMs)
        prep.current = null
        back()
      }),
      onNative('ended', (d: { positionMs: number; next: boolean } & NativeTracks) => {
        const p = prep.current
        if (p) noteTracks(p, d)
        if (p) finish(p, d.positionMs)
        prep.current = null
        if (d.next && p?.next) start(p.next.Id, 0, true)
        else back()
      }),
      onNative('error', (d: { message: string }) => {
        toast(t('player.error', { message: d && d.message || '' }))
      }),
    ]
    return () => offs.forEach((f) => f())
  }, [])

  // The native activity covers the WebView; this is only seen for a moment.
  const art = current ? landscapeUrl(api, current.item, 1280) : undefined
  return (
    <div class="player native" data-nav-layer>
      {art ? <div class="player-poster" style={{ backgroundImage: `url("${art}")` }} /> : null}
      <div class="spinner" />
    </div>
  )
}

/* ======================================================================
 * Browser / webOS: HTML5 video with tvOS-style controls.
 * ==================================================================== */

type Panel = null | 'tracks'
/** How long "Salta intro / riassunto" stays on screen by itself. */
const SKIP_MS = 8000

function WebPlayer({ id, startMs = 0 }: { id: string; startMs?: number }) {
  const { api, settings, back, toast } = useApp()
  const video = useRef<HTMLVideoElement>(null)
  const hls = useRef<Hls | null>(null)
  const [p, setP] = useState<Prepared | null>(null)
  const prepRef = useRef<Prepared | null>(null)
  const [pos, setPos] = useState(0)
  /** Settings → Subtitle timing: positive shows them later. */
  const subDelay = settings.subtitleDelayMs || 0
  const [dur, setDur] = useState(0)
  const [paused, setPaused] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [overlay, setOverlay] = useState(true)
  const [panel, setPanel] = useState<Panel>(null)
  const [chaptersOpen, setChaptersOpen] = useState(false)
  const [cues, setCues] = useState<Cue[]>([])
  /** The next-episode card was closed with Back. */
  const [nextDismissed, setNextDismissed] = useState(false)
  const goingNext = useRef(false)
  /** Start of the intro / recap whose "Salta" button was closed with Back. */
  const [skipDismissed, setSkipDismissed] = useState(-1)
  /** "Salta" shows for a few seconds, then only together with the controls. */
  const [skipFresh, setSkipFresh] = useState(false)
  const [skipBump, setSkipBump] = useState(0)
  /** On the next-episode card, "Nascondi" is selected instead of the card. */
  const [hideSel, setHideSel] = useState(false)
  const hideTimer = useRef<number | undefined>(undefined)
  const lastReport = useRef(0)
  // Last known position: on exit the <video> may already be gone (and would read 0, wiping the resume point).
  const lastPos = useRef(0)
  const seekTarget = useRef<number | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const menuOpen = () => !!(document.querySelector('.bold-sheet, .bold-chapters') || (document.activeElement as HTMLElement | null)?.closest?.('.player-bottom'))

  /** Show the controls. While playing, they (and any open menu) close after a few idle seconds; paused, they stay. */
  function poke() {
    setOverlay(true)
    hideIn(menuOpen() ? 6000 : 4000)
  }
  function hideIn(ms: number) {
    clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      if (!video.current || video.current.paused) return
      hideControls()
    }, ms)
  }
  function hideControls() {
    setPanel(null)
    leaveControls()
    setOverlay(false)
  }

  function stopReport() {
    const cur = prepRef.current
    if (!cur) return
    // Going on to the next episode from the credits counts as having finished this one.
    if (goingNext.current && cur.item.RunTimeTicks) { api.reportStop(reportBody(cur, cur.item.RunTimeTicks / TICKS_PER_MS, false)); if (cur.playMethod !== 'DirectPlay') api.stopEncoding(cur.playSessionId); return }
    const t = video.current ? video.current.currentTime : 0
    api.reportStop(reportBody(cur, t > 0 ? t * 1000 : lastPos.current, false))
    if (cur.playMethod !== 'DirectPlay') api.stopEncoding(cur.playSessionId)
  }

  async function load(itemId: string, opts: PrepareOpts, quiet = false) {
    setBuffering(true)
    try {
      const prepared = await prepare(api, itemId, settings, opts)
      stopReport()
      lastPos.current = opts.startMs
      prepRef.current = prepared
      setP(prepared)
      attach(prepared, opts.startMs)
      loadSubtitle(prepared, prepared.subtitleIndex)
      api.reportStart(reportBody(prepared, opts.startMs, false))
      if (!quiet) poke()
      goingNext.current = false
      setPos(opts.startMs)
      setNextDismissed(false)
      setSkipDismissed(-1)
    } catch (e) {
      toast(t('player.unavailable'))
      back()
    }
  }

  function attach(prepared: Prepared, fromMs: number) {
    const v = video.current!
    hls.current?.destroy()
    hls.current = null
    const nativeHls = !!v.canPlayType('application/vnd.apple.mpegurl')
    if (prepared.isHls && !nativeHls && Hls.isSupported()) {
      const h = new Hls({ startPosition: fromMs / 1000, maxBufferLength: 30 })
      h.loadSource(prepared.url)
      h.attachMedia(v)
      h.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) toast(t('player.streamError')) })
      hls.current = h
    } else {
      v.src = prepared.url
      seekTarget.current = fromMs / 1000
    }
    v.play().catch(() => setPaused(true))
  }

  async function loadSubtitle(prepared: Prepared, index?: number) {
    setCues([])
    if (index === undefined || index < 0) return
    const s = prepared.subtitleStreams.find((x) => x.Index === index)
    if (!s) return
    const url = vttUrl(api, prepared, s)
    if (!url) return
    try { setCues(parseVtt(await (await fetch(url)).text())) } catch { toast(t('player.subsUnavailable')) }
  }

  function chooseSubtitle(index: number) {
    const cur = prepRef.current!
    setPanel(null)
    rememberForSeries(api, { ...cur, subtitleIndex: index }, 'sub')
    const s = cur.subtitleStreams.find((x) => x.Index === index)
    if (index >= 0 && s && !s.IsTextSubtitleStream) {
      // Image subtitles (PGS/DVD): the server must burn them in.
      toast(t('player.preparingSubs'))
      load(cur.item.Id, { startMs: video.current!.currentTime * 1000, audioIndex: cur.audioIndex, subtitleIndex: index, burnSubtitle: true, mediaSourceId: cur.source.Id })
      return
    }
    const next = { ...cur, subtitleIndex: index }
    prepRef.current = next
    setP(next)
    loadSubtitle(next, index)
  }

  /**
   * Switch the audio track inside the file on the TV itself (LG exposes every track): instant and with no conversion.
   * Returns false where that is not possible (then the server has to prepare a stream with that track).
   */
  function switchTrackOnTv(cur: Prepared, index: number): boolean {
    const tracks = (video.current as any)?.audioTracks
    const n = cur.audioStreams.findIndex((x) => x.Index === index)
    if (cur.playMethod !== 'DirectPlay' || !tracks || n < 0 || tracks.length !== cur.audioStreams.length) return false
    for (let i = 0; i < tracks.length; i++) if (i !== n) tracks[i].enabled = false
    tracks[n].enabled = true
    return !!tracks[n].enabled
  }

  function chooseAudio(index: number) {
    const cur = prepRef.current!
    setPanel(null)
    rememberForSeries(api, { ...cur, audioIndex: index }, 'audio')
    if (index === cur.audioIndex) return
    if (switchTrackOnTv(cur, index)) {
      const next = { ...cur, audioIndex: index }
      prepRef.current = next
      setP(next)
      poke()
      return
    }
    toast(t('player.changingAudio'))
    const sub = cur.subtitleStreams.find((x) => x.Index === cur.subtitleIndex)
    load(cur.item.Id, {
      startMs: video.current!.currentTime * 1000, audioIndex: index, mediaSourceId: cur.source.Id,
      subtitleIndex: cur.subtitleIndex, noDirectPlay: true,
      burnSubtitle: !!sub && !sub.IsTextSubtitleStream,   // keep picture subtitles on screen
    })
  }

  // Scrubbing: arrows move a preview cursor (with trickplay thumbnail); the jump happens after a short pause.
  const [scrubMs, setScrubMs] = useState<number | null>(null)
  const scrubTimer = useRef<number | undefined>(undefined)
  const scrubRef = useRef<number | null>(null)
  function seekBy(sec: number) {
    const v = video.current
    if (!v) return
    const max = (v.duration && isFinite(v.duration) ? v.duration * 1000 : dur) - 1000
    const from = scrubRef.current ?? v.currentTime * 1000
    const to = Math.max(0, Math.min(max, from + sec * 1000))
    scrubRef.current = to
    setScrubMs(to)
    poke()
    clearTimeout(scrubTimer.current)
    scrubTimer.current = window.setTimeout(() => {
      if (scrubRef.current !== null) v.currentTime = scrubRef.current / 1000
      scrubRef.current = null
      setScrubMs(null)
    }, 900)
  }

  // Pointer: click the picture to pause / play, move to show the controls, click the bar to seek.
  // A hand holding the remote never keeps the pointer still: only a real move (about 4% of the screen width within
  // half a second) shows the controls, and right after a key — above all Back — the pointer is ignored for a while.
  const anchor = useRef({ x: -1, y: -1, at: 0 })
  const ignorePointerUntil = useRef(0)
  function onPointerMove(e: MouseEvent) {
    const now = Date.now()
    const o = anchor.current
    if (now < ignorePointerUntil.current || o.x < 0 || now - o.at > 500) {
      anchor.current = { x: e.clientX, y: e.clientY, at: now }
      if (now < ignorePointerUntil.current) return
    }
    // Pointing at the next-episode card or at "Salta…" selects it: the controls go away.
    if ((e.target as HTMLElement).closest('.next-up, .skip-btn')) {
      setHideSel(!!(e.target as HTMLElement).closest('.next-hide'))
      if (overlay) selectPrompt()
      return
    }
    const moved = Math.abs(e.clientX - anchor.current.x) + Math.abs(e.clientY - anchor.current.y)
    if (moved < window.innerWidth * 0.04) return
    anchor.current = { x: e.clientX, y: e.clientY, at: now }
    poke()
  }
  // A click on the picture first closes whatever is open (track panel, chapters); only with nothing open it pauses / resumes.
  function onVideoClick() {
    if (panel) { setPanel(null); leaveControls(); poke(); return }
    if (chaptersOpen) { leaveControls(); poke(); return }
    togglePlay()
  }
  function onActionsLeave() {
    const a = document.activeElement as HTMLElement | null
    if (a && a.closest('.player-bottom')) a.blur()
  }
  function onScrubClick(e: MouseEvent) {
    const v = video.current
    if (!v) return
    e.stopPropagation()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const total = v.duration && isFinite(v.duration) ? v.duration * 1000 : dur
    if (!total) return
    v.currentTime = (Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total) / 1000
    poke()
  }

  function togglePlay() {
    const v = video.current
    if (!v) return
    if (v.paused) { v.play(); hideSoon() } else { v.pause(); poke() }
  }

  /** Playback resumed: hide the controls almost at once (an open menu keeps its normal idle time). */
  function hideSoon() { if (menuOpen()) poke(); else hideIn(700) }

  function leaveControls() {
    const a = document.activeElement as HTMLElement | null
    if (a && a.closest('.player-bottom')) a.blur()
    setChaptersOpen(false)
  }

  const activeSegment = p?.segments.find((s) =>
    (s.Type === 'Intro' || s.Type === 'Recap' || s.Type === 'Preview') &&
    pos >= s.StartTicks / TICKS_PER_MS && pos < s.EndTicks / TICKS_PER_MS - 1000)

  function skipSegment() {
    if (!activeSegment || !video.current) return
    clearTimeout(hideTimer.current)
    hideControls()
    video.current.currentTime = activeSegment.EndTicks / TICKS_PER_MS / 1000
  }

  function playNext() {
    const cur = prepRef.current
    if (!cur?.next || goingNext.current) return
    goingNext.current = true
    clearTimeout(hideTimer.current)
    hideControls()
    setNextDismissed(true)
    load(cur.next.Id, { startMs: 0 }, true)  // starts clean, without the controls on top
  }

  // Next-episode card: during the credits (or the last 20 s). It is "selected" when nothing else is on screen.
  const outro = p?.segments.find((s) => s.Type === 'Outro')
  const nextFrom = outro ? outro.StartTicks / TICKS_PER_MS : dur - 20000
  const inNext = !!(p?.next && settings.autoplayNext && dur > 0 && pos >= nextFrom)
  const nextShown = inNext && !nextDismissed
  const nextSelected = nextShown && !overlay && !panel
  // "Salta intro / riassunto" works the same way: selected when it is the only thing on screen, Back closes it.
  const skipShown = !!activeSegment && !nextShown && skipDismissed !== activeSegment.StartTicks && (skipFresh || overlay)
  const skipSelected = skipShown && !overlay && !panel
  const segStart = activeSegment ? activeSegment.StartTicks : -1
  useEffect(() => {
    setSkipFresh(segStart >= 0)
    if (segStart < 0) return
    const t = window.setTimeout(() => setSkipFresh(false), SKIP_MS)
    return () => clearTimeout(t)
  }, [segStart, skipBump])
  useEffect(() => { if (!nextSelected) setHideSel(false) }, [nextSelected])
  /** Hide the controls and leave the prompt (Salta / next episode) selected. */
  function selectPrompt() { clearTimeout(hideTimer.current); setSkipBump((n) => n + 1); setSkipFresh(true); hideControls() }
  useEffect(() => { if (!activeSegment) setSkipDismissed(-1) }, [!activeSegment])  // out of the intro: going back offers it again
  useEffect(() => { if (!inNext && !goingNext.current) setNextDismissed(false) }, [inNext])

  const chapterList = (p?.item.Chapters || []).map((c, i) => ({ name: c.Name || t('player.chapter', { n: i + 1 }), ms: c.StartPositionTicks / TICKS_PER_MS }))

  function seekTo(ms: number) {
    if (video.current) video.current.currentTime = ms / 1000
    leaveControls()
    poke()
  }

  // Remote control ("Bold" layout).
  // Video (nothing focused): OK pause/play, ◀▶ seek, ▼ shows the controls, ▼ again goes to the buttons under the bar.
  // Buttons: ◀▶ between them, OK presses, ▼ opens the chapters (if any), ▲ returns to the video.
  // Chapters: ◀▶ move, OK jumps there, ▲ returns to the video.
  // Back undoes one step at a time (panel or chapters → controls → clean picture → next-episode card) and only then leaves.
  // Next-episode card: selected when the controls are hidden; ▲ from the controls goes to it, ▲ again to its "Nascondi".
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const a = document.activeElement as HTMLElement | null
      const zone = panel ? 'panel' : a?.closest?.('.bold-pills') ? 'pills' : a?.closest?.('.bold-chapters') ? 'chapters' : 'video'
      const k = e.key
      const handled = () => { e.preventDefault(); e.stopImmediatePropagation() }
      ignorePointerUntil.current = Date.now() + (isBackKey(e) ? 3000 : 1000)
      if (isBackKey(e) || k === 'Backspace') {
        if (zone === 'panel') { handled(); closePanel(); return }
        if (chaptersOpen) { handled(); setChaptersOpen(false); focusPill('chapters'); poke(); return }
        if (scrubRef.current !== null) { handled(); clearTimeout(scrubTimer.current); scrubRef.current = null; setScrubMs(null); return }
        if (overlay) { handled(); clearTimeout(hideTimer.current); hideControls(); return }
        if (nextShown) { handled(); setNextDismissed(true); return }
        if (skipShown) { handled(); setSkipDismissed(activeSegment!.StartTicks); return }
        return  // leave the player
      }
      if (zone === 'panel') {
        poke()
        // ◀▶ jump between Audio and Sottotitoli, to the track in use (the columns have different lengths).
        if (k === 'ArrowLeft' || k === 'ArrowRight') {
          handled()
          const col = document.querySelectorAll('.bold-sheet .bold-col')[k === 'ArrowLeft' ? 0 : 1]
          if (col && !col.contains(a)) focusEl((col.querySelector('.bopt.on') || col.querySelector('.bopt')) as HTMLElement | null, { instant: true })
        }
        // ▲▼ stay inside the column.
        if ((k === 'ArrowUp' || k === 'ArrowDown') && a?.classList.contains('bopt')) {
          handled()
          const to = (k === 'ArrowUp' ? a.previousElementSibling : a.nextElementSibling) as HTMLElement | null
          if (to) focusEl(to)
        }
        return
      }  // spatial navigation handles the list; any key keeps it open
      if (zone === 'pills') {
        poke()
        if (k === 'ArrowUp') { handled(); if (nextShown || skipShown) selectPrompt(); else leaveControls() }
        else if (k === 'ArrowDown') { handled(); if (chapterList.length > 1) openChapters() }
        return
      }
      if (zone === 'chapters') {
        poke()
        if (k === 'ArrowUp') { handled(); leaveControls() }
        else if (k === 'ArrowDown') handled()
        return
      }
      if (k === 'Enter' || k === ' ' || k === 'MediaPlayPause' || e.keyCode === 13 || e.keyCode === 415 || e.keyCode === 19) {
        handled()
        if (nextSelected && k !== 'MediaPlayPause') { if (hideSel) setNextDismissed(true); else playNext(); return }
        if (skipSelected && k !== 'MediaPlayPause') { skipSegment(); return }
        togglePlay()
      } else if (k === 'MediaPlay') { handled(); video.current?.play(); hideSoon() }
      else if (k === 'MediaPause') { handled(); video.current?.pause(); poke() }
      else if (k === 'ArrowLeft' || k === 'MediaRewind' || e.keyCode === 412) { handled(); seekBy(-10) }
      else if (k === 'ArrowRight' || k === 'MediaFastForward' || e.keyCode === 417) { handled(); seekBy(10) }
      else if (k === 'ArrowDown') {
        handled()
        const b = document.querySelector('.bold-pills [data-nav]') as HTMLElement | null
        if (nextSelected && hideSel) { setHideSel(false); return }  // from "Nascondi" back to the card
        if (overlay && b) focusEl(b, { instant: true })
        poke()
      }
      else if (k === 'ArrowUp') { handled(); if (overlay && (nextShown || skipShown)) selectPrompt(); else if (nextSelected && !hideSel) setHideSel(true); else if (!hideSel) poke() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [panel, overlay, chaptersOpen, nextShown, nextSelected, skipShown, skipSelected, hideSel, activeSegment, p, dur])

  function focusPill(cls: string) {
    requestAnimationFrame(() => {
      const b = document.querySelector('.bold-pills .' + cls) as HTMLElement | null
      if (b) focusEl(b, { instant: true })
    })
  }
  function openPanel() { setPanel('tracks'); setOverlay(true); hideIn(6000) }
  function openChapters() { setChaptersOpen(true); setOverlay(true); hideIn(6000) }
  function closePanel() { setPanel(null); focusPill('tracks') }
  useEffect(() => {
    if (panel) requestAnimationFrame(() => panelRef.current && focusFirst(panelRef.current))
  }, [panel])
  useEffect(() => {
    if (!chaptersOpen) return
    requestAnimationFrame(() => {
      const c = (document.querySelector('.bold-chapters .bchap.on') || document.querySelector('.bold-chapters .bchap')) as HTMLElement | null
      if (c) focusEl(c, { instant: true })
    })
  }, [chaptersOpen])

  // Video element events.
  useEffect(() => {
    const v = video.current!
    const onTime = () => {
      const ms = v.currentTime * 1000
      setPos(ms)
      if (ms > 0) lastPos.current = ms
      if (v.duration && isFinite(v.duration)) setDur(v.duration * 1000)
      const cur = prepRef.current
      if (cur && Date.now() - lastReport.current > 10000) {
        lastReport.current = Date.now()
        api.reportProgress(reportBody(cur, ms, v.paused, { EventName: 'timeupdate' }))
      }
    }
    const onMeta = () => {
      if (seekTarget.current) { v.currentTime = seekTarget.current; seekTarget.current = null }
      const cur = prepRef.current
      // The TV starts with the file's first track: use the one Jellyfin picked for this user.
      if (cur && cur.audioIndex !== undefined && cur.audioStreams.length > 1 && cur.audioStreams[0].Index !== cur.audioIndex && cur.playMethod === 'DirectPlay' && !switchTrackOnTv(cur, cur.audioIndex)) {
        // Some files list their tracks a moment later; if the TV can't switch, the server prepares that track.
        window.setTimeout(() => {
          if (prepRef.current?.playSessionId !== cur.playSessionId || switchTrackOnTv(cur, cur.audioIndex!)) return
          const sub = cur.subtitleStreams.find((x) => x.Index === cur.subtitleIndex)
          load(cur.item.Id, { startMs: v.currentTime * 1000, audioIndex: cur.audioIndex, mediaSourceId: cur.source.Id, subtitleIndex: cur.subtitleIndex,
            noDirectPlay: true, burnSubtitle: !!sub && !sub.IsTextSubtitleStream }, true)
        }, 1000)
      }
      if ((!v.duration || !isFinite(v.duration)) && cur?.source.RunTimeTicks) setDur(cur.source.RunTimeTicks / TICKS_PER_MS)
    }
    const onPlay = () => { setPaused(false); hideSoon() }
    const onPause = () => {
      if (v.ended) return  // the end of the video, not a pause
      setPaused(true); setOverlay(true)
      const cur = prepRef.current
      if (cur) api.reportProgress(reportBody(cur, v.currentTime * 1000, true, { EventName: 'pause' }))
    }
    const onWaiting = () => setBuffering(true)
    const onPlaying = () => setBuffering(false)
    const onEnded = () => {
      const cur = prepRef.current
      if (cur?.next && settings.autoplayNext) playNext()
      else { stopReport(); prepRef.current = null; back() }
    }
    const onError = () => { if (prepRef.current) toast(t('player.unsupported')) }
    v.addEventListener('timeupdate', onTime)
    v.addEventListener('loadedmetadata', onMeta)
    v.addEventListener('play', onPlay)
    v.addEventListener('pause', onPause)
    v.addEventListener('waiting', onWaiting)
    v.addEventListener('playing', onPlaying)
    v.addEventListener('canplay', onPlaying)
    v.addEventListener('ended', onEnded)
    v.addEventListener('error', onError)
    load(id, { startMs })
    return () => {
      stopReport()
      hls.current?.destroy()
      v.removeAttribute('src')
      v.load()
      clearTimeout(hideTimer.current)
    }
  }, [])

  const item = p?.item
  const title = item ? (item.Type === 'Episode' ? item.SeriesName : item.Name) : ''
  const cue = cues.length ? cues.find((c) => pos - subDelay >= c.start && pos - subDelay <= c.end) : undefined
  const shown = scrubMs ?? pos
  const pct = dur ? Math.min(100, (shown / dur) * 100) : 0
  const trick = p ? trickplay(api, p) : null
  const showUi = overlay || !!panel
  const hasChapters = chapterList.length > 1
  // One segment per chapter (a single one without chapters); the current one is thicker.
  const bounds = hasChapters && dur ? chapterList.map((c, i) => [i === 0 ? 0 : c.ms, i + 1 < chapterList.length ? chapterList[i + 1].ms : dur]) : [[0, dur || 1]]
  const curCh = hasChapters ? Math.max(0, chapterList.findIndex((c, i) => shown >= c.ms && (i + 1 >= chapterList.length || shown < chapterList[i + 1].ms))) : -1
  const segs = (
    <div class="bold-segs">
      <div class="scrub-hit" onClick={onScrubClick} />
      {bounds.map(([a, b], i) => {
        const f = Math.max(0, Math.min(1, (shown - a) / Math.max(1, b - a)))
        return <div class={'bseg' + (i === curCh || !hasChapters ? ' cur' : '')} style={{ flex: Math.max(1, b - a) }}><i style={{ width: (f * 100).toFixed(2) + '%' }} /></div>
      })}
      {scrubMs !== null ? (
        <div class="trick" style={{ left: Math.min(92, Math.max(8, pct)) + '%' }}>
          {trick ? <div class="trick-img" style={trickStyle(trick, scrubMs, (36 * remPx()) / trick.width)} /> : null}
          <div class="trick-time">{formatClock(scrubMs)}</div>
          {hasChapters ? <div class="trick-chapter">{chapterList[curCh]?.name}</div> : null}
        </div>
      ) : null}
    </div>
  )
  const line = [
    item?.Type === 'Episode' ? `${episodeLabel(item)} · ${item.Name}` : (item?.ProductionYear ? String(item.ProductionYear) : ''),
  ].filter(Boolean).join('')

  return (
    <div class="player bold" data-nav-layer onMouseMove={onPointerMove} onWheel={poke}>
      <video ref={video} class="video" playsInline preload="auto" onClick={onVideoClick} />
      {buffering && !paused ? <div class="spinner" /> : null}
      <div class={'pause-badge' + (paused ? ' show' : '')}><Icon name="pause" /></div>

      {cue ? (
        <div class={'subtitle-line' + (showUi ? (chaptersOpen ? ' raised chapters' : ' raised bold') : nextShown ? ' raised next' : '')}
          dangerouslySetInnerHTML={{ __html: cue.text.replace(/\n/g, '<br>') }} />
      ) : null}

      <div class={'player-ui' + (showUi ? ' show' : '') + (paused ? ' paused' : '')}>
        <div class="bold-shade" />
        {!chaptersOpen ? (
          <div class="player-bottom bold-bottom">
            <div class="bold-title">
              <div class="bold-eyebrow">{t('player.watching')}</div>
              <h2>{title}</h2>
              <div class="bold-now">
                {line}
                {hasChapters && curCh >= 0 ? <>{line ? ' · ' : ''}{t('player.chapter', { n: curCh + 1 })} · <b>{chapterList[curCh].name}</b></> : null}
              </div>
            </div>
            {segs}
            <div class="bold-row">
              <div class="bold-pills" data-nav-group data-no-autofocus onMouseLeave={onActionsLeave}>
                <button data-nav class="bpill tracks" onClick={openPanel}><Icon name="subtitles" /> {t('player.audioSubs')}</button>
                {hasChapters ? <button data-nav class="bpill chapters" onClick={openChapters}><Icon name="list" /> {t('player.chapters')}</button> : null}
              </div>
              <span class="bold-time">{formatClock(shown)} &nbsp;/&nbsp; -{formatClock(Math.max(0, dur - shown))}</span>
            </div>
          </div>
        ) : (
          <div class="player-bottom bold-chapters-wrap">
            {segs}
            <h3 class="bold-h3">{t('player.chapters')}</h3>
            <div class="bold-chapters" data-scroll="x" data-nav-group data-no-autofocus onMouseLeave={onActionsLeave}>
              {chapterList.map((c, i) => (
                <button data-nav class={'bchap' + (i === curCh ? ' on' : '') + (i < curCh ? ' played' : '')} onClick={() => seekTo(c.ms)}>
                  <div class="bchap-img">
                    {trick ? <div class="bchap-thumb" style={trickStyle(trick, Math.min(c.ms + 1500, Math.max(0, dur - 1000)), (36 * remPx()) / trick.width)} /> : null}
                    <span class="bchap-num">{i + 1}</span>
                  </div>
                  <div class="bchap-cap"><b>{c.name}</b><span>{formatClock(c.ms)}</span></div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {skipShown && activeSegment ? (
        <div class={'skip-btn' + (skipSelected ? ' sel' : '') + (chaptersOpen ? ' chapters' : '')} onClick={(e) => { e.stopPropagation(); skipSegment() }}>
          <Icon name="forward" /> {activeSegment.Type === 'Recap' ? t('player.skipRecap') : activeSegment.Type === 'Preview' ? t('player.skipPreview') : t('player.skipIntro')}
        </div>
      ) : null}

      {nextShown && p?.next ? (
        <div class={'next-up' + (nextSelected && !hideSel ? ' sel' : '') + (chaptersOpen ? ' chapters' : '')} onClick={(e) => { e.stopPropagation(); playNext() }}>
          {landscapeUrl(api, p.next, 640) ? <img src={landscapeUrl(api, p.next, 640)} alt="" /> : null}
          <div class="next-up-shade" />
          <div class="next-up-text">
            <div class="next-up-eyebrow">{t('player.nextEpisode')} · {formatClock(Math.max(0, dur - pos))}</div>
            <div class="next-up-title">{episodeLabel(p.next)} · {p.next.Name}</div>
          </div>
          <div class={'next-hide' + (nextSelected && hideSel ? ' sel' : '')} onClick={(e) => { e.stopPropagation(); setNextDismissed(true) }}>{t('player.hide')}</div>
          <div class="next-up-play"><Icon name="play" /></div>
          <div class="next-up-bar" style={{ width: Math.min(100, Math.max(0, ((pos - nextFrom) / Math.max(1, dur - nextFrom)) * 100)) + '%' }} />
        </div>
      ) : null}

      {panel && p ? (
        <div class="bold-sheet" ref={panelRef} data-nav-layer>
          <div class="bold-col"><h4>{t('player.audio')}</h4><div class="bold-list" data-scroll="y" data-nav-group>
            {p.audioStreams.map((s) => (
              <button data-nav class={'bopt' + (s.Index === p.audioIndex ? ' on' : '')} onClick={() => chooseAudio(s.Index)}>
                {streamLabel(s)}
              </button>
            ))}
          </div></div>
          <div class="bold-col"><h4>{t('player.subtitles')}</h4><div class="bold-list" data-scroll="y" data-nav-group>
            <button data-nav {...((p.subtitleIndex ?? -1) < 0 ? { 'data-autofocus': '' } : {})}
              class={'bopt' + ((p.subtitleIndex ?? -1) < 0 ? ' on' : '')} onClick={() => chooseSubtitle(-1)}>
              Disattivati
            </button>
            {p.subtitleStreams.map((s) => (
              <button data-nav {...(s.Index === p.subtitleIndex ? { 'data-autofocus': '' } : {})}
                class={'bopt' + (s.Index === p.subtitleIndex ? ' on' : '')} onClick={() => chooseSubtitle(s.Index)}>
                {streamLabel(s)}
              </button>
            ))}
          </div></div>
        </div>
      ) : null}
    </div>
  )
}
