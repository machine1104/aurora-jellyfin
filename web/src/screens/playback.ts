/** Everything both players need to start a stream and report it to Jellyfin. */
import type { Api, SeriesTracks, TrackChoice } from '../api/jellyfin'
import { TICKS_PER_MS } from '../api/jellyfin'
import { deviceProfile } from '../api/profile'
import type { Item, MediaSegment, MediaSource, MediaStream } from '../api/types'
import { isAndroid } from '../platform'
import type { Settings } from '../store'
import { t } from '../i18n'
import { audioPickedFor, isOffline, localItem, nextStored, type Download } from '../offline'

export interface Prepared {
  /** Playing from the device. */
  local?: Download
  item: Item
  source: MediaSource
  url: string
  isHls: boolean
  playMethod: 'DirectPlay' | 'DirectStream' | 'Transcode'
  playSessionId: string
  audioStreams: MediaStream[]
  subtitleStreams: MediaStream[]
  audioIndex?: number
  subtitleIndex?: number   // -1 = off
  segments: MediaSegment[]
  next: Item | null
}

export interface PrepareOpts {
  startMs: number
  /** File being played. Jellyfin ignores the chosen audio / burned subtitle track unless the file is named too. */
  mediaSourceId?: string
  audioIndex?: number
  subtitleIndex?: number
  /** Ask the server to remux/transcode (needed to switch audio in a browser). */
  noDirectPlay?: boolean
  /** Image subtitles in a browser must be burned in by the server. */
  burnSubtitle?: boolean
}

function pickSubtitle(source: MediaSource, settings: Settings): number | undefined {
  const subs = (source.MediaStreams || []).filter((s) => s.Type === 'Subtitle')
  if (!subs.length) return -1
  if (source.DefaultSubtitleStreamIndex !== undefined && source.DefaultSubtitleStreamIndex >= 0) return source.DefaultSubtitleStreamIndex
  if (!settings.subtitlesByDefault) return -1
  const ita = subs.find((s) => /^(ita|it)$/i.test(s.Language || ''))
  return (ita || subs[0]).Index
}

const choiceOf = (s: MediaStream): TrackChoice => ({ lang: s.Language || '', title: s.Title || undefined, forced: s.IsForced || undefined, sdh: s.IsHearingImpaired || undefined })

/** The episode's track closest to the one chosen for the series: same language, then same name, forced and SDH kind. */
export function findTrack(list: MediaStream[], want: TrackChoice): MediaStream | undefined {
  const score = (s: MediaStream) => ((s.Title || '') === (want.title || '') ? 4 : 0) + (!!s.IsForced === !!want.forced ? 2 : 0)
    + (!!s.IsHearingImpaired === !!want.sdh ? 2 : 0) + (/comment/i.test(s.Title || '') ? -3 : 0)
  return list.filter((s) => (s.Language || '') === want.lang).sort((a, b) => score(b) - score(a) || a.Index - b.Index)[0]
}

/** A track picked by hand: two in the same language may differ only in their place in the file. */
export type PickedTrack = TrackChoice & { index: number }
export const pickedTrack = (s: MediaStream): PickedTrack => ({ ...choiceOf(s), index: s.Index })
export const findPicked = (list: MediaStream[], want: PickedTrack): MediaStream | undefined =>
  list.find((s) => s.Index === want.index && (s.Language || '') === want.lang && (s.Title || '') === (want.title || '')) || findTrack(list, want)

/** Remember the user's choice for the whole series (films: nothing to do, Jellyfin remembers them itself). */
export function rememberForSeries(api: Api, p: Prepared, kind: 'audio' | 'sub') {
  if (p.item.Type !== 'Episode' || !p.item.SeriesId) return
  const change: SeriesTracks = {}
  if (kind === 'audio') {
    const s = p.audioStreams.find((x) => x.Index === p.audioIndex)
    if (!s) return
    change.audio = choiceOf(s)
  } else {
    const s = p.subtitleStreams.find((x) => x.Index === p.subtitleIndex)
    change.sub = s ? choiceOf(s) : 'off'
  }
  api.saveSeriesTracks(p.item.SeriesId, change).catch(() => undefined)
}

export async function prepare(api: Api, id: string, settings: Settings, opts: PrepareOpts): Promise<Prepared> {
  const item = await api.item(id)
  // A new episode (not a reload for a track change) starts with the languages chosen for its series.
  if (item.Type === 'Episode' && item.SeriesId && opts.audioIndex === undefined && opts.subtitleIndex === undefined) {
    const want = await api.seriesTracks(item.SeriesId)
    const file = item.MediaSources?.[0]
    const streams = file?.MediaStreams || []
    const a = want.audio && findTrack(streams.filter((s) => s.Type === 'Audio'), want.audio)
    // On LG picture subtitles would force a conversion of the video: there only text ones are picked by themselves.
    const t = want.sub && want.sub !== 'off'
      ? findTrack(streams.filter((s) => s.Type === 'Subtitle' && (isAndroid || s.IsTextSubtitleStream)), want.sub) : undefined
    opts = { ...opts, ...(a ? { audioIndex: a.Index, mediaSourceId: file!.Id } : {}), ...(want.sub === 'off' ? { subtitleIndex: -1 } : t ? { subtitleIndex: t.Index } : {}) }
  }
  const info = await api.playbackInfo(id, deviceProfile(), {
    startTicks: Math.round(opts.startMs * TICKS_PER_MS),
    audioIndex: opts.audioIndex,
    subtitleIndex: opts.burnSubtitle ? opts.subtitleIndex : undefined,
    maxBitrate: settings.maxBitrate || undefined,
    noDirectPlay: opts.noDirectPlay,
    mediaSourceId: opts.mediaSourceId,
  })
  if (info.ErrorCode) throw new Error(info.ErrorCode)
  const source = info.MediaSources[0]
  if (!source) throw new Error('NoMediaSource')

  let url: string
  let playMethod: Prepared['playMethod']
  if (source.SupportsDirectPlay && !opts.noDirectPlay && !opts.burnSubtitle) {
    url = api.streamUrl(id, source, info.PlaySessionId); playMethod = 'DirectPlay'
  } else if (source.TranscodingUrl) {
    url = api.absolute(source.TranscodingUrl)
    playMethod = /[?&]VideoCodec=copy|static=true/i.test(source.TranscodingUrl) ? 'DirectStream' : 'Transcode'
  } else if (source.SupportsDirectStream) {
    url = api.streamUrl(id, source, info.PlaySessionId); playMethod = 'DirectStream'
  } else throw new Error('NoCompatibleStream')

  const streams = source.MediaStreams || []
  const [segments, next] = await Promise.all([
    api.segments(id),
    item.Type === 'Episode' && item.SeriesId
      ? api.episodes(item.SeriesId, undefined, item.Id, 2).then((e) => e.find((x) => x.Id !== item.Id) || null).catch(() => null)
      : Promise.resolve(null),
  ])

  return {
    item, source, url, playMethod,
    isHls: /\.m3u8/i.test(url),
    playSessionId: info.PlaySessionId,
    audioStreams: streams.filter((s) => s.Type === 'Audio'),
    subtitleStreams: streams.filter((s) => s.Type === 'Subtitle'),
    audioIndex: opts.audioIndex ?? source.DefaultAudioStreamIndex,
    subtitleIndex: opts.subtitleIndex ?? pickSubtitle(source, settings),
    segments,
    next,
  }
}

/** Same as prepare() for a title on the device: nothing here needs the server. */
export async function prepareLocal(api: Api, d: Download, settings: Settings): Promise<Prepared> {
  const item = localItem(d)
  const streams = d.streams.filter((s) => s.Type !== 'Subtitle' || !s.IsExternal || d.subs.some((x) => x.index === s.Index && d.files.includes(x.file)))
  let audioIndex = d.audioIndex, subtitleIndex = d.subtitleIndex
  let next: Item | null = nextStored(d)?.item || null
  if (!isOffline() && item.SeriesId) {
    // With the server at hand: the languages chosen meanwhile, and the next episode even if it isn't stored.
    const late = new Promise<null>((r) => setTimeout(() => r(null), 2500))
    const [want, eps] = await Promise.all([
      Promise.race([api.seriesTracks(item.SeriesId), late]),
      Promise.race([api.episodes(item.SeriesId, undefined, item.Id, 2).catch(() => null), late]),
    ])
    const a = want?.audio && findTrack(streams.filter((s) => s.Type === 'Audio'), want.audio)
    if (a) audioIndex = a.Index
    if (want?.sub === 'off') subtitleIndex = -1
    else if (want?.sub) subtitleIndex = findTrack(streams.filter((s) => s.Type === 'Subtitle'), want.sub)?.Index ?? subtitleIndex
    if (eps) next = eps.find((x) => x.Id !== item.Id) || null
  }
  // An audio picked by hand comes first: the latest between the one of the download and the one of the player.
  const later = audioPickedFor(d)
  if (later) audioIndex = findPicked(streams.filter((s) => s.Type === 'Audio'), later)?.Index ?? audioIndex
  else if (d.audioPicked) audioIndex = d.audioIndex
  const source: MediaSource = { Id: d.sourceId, MediaStreams: streams }
  return {
    local: d, item, source, url: d.url, isHls: d.hls, playMethod: 'DirectPlay', playSessionId: '',
    audioStreams: streams.filter((s) => s.Type === 'Audio'),
    subtitleStreams: streams.filter((s) => s.Type === 'Subtitle'),
    audioIndex, subtitleIndex: subtitleIndex >= 0 ? subtitleIndex : pickSubtitle(source, settings),
    segments: d.segments, next,
  }
}

export function reportBody(p: Prepared, positionMs: number, paused: boolean, extra: Record<string, unknown> = {}) {
  return {
    ItemId: p.item.Id,
    MediaSourceId: p.source.Id,
    PlaySessionId: p.playSessionId || undefined,
    PositionTicks: Math.round(positionMs * TICKS_PER_MS),
    IsPaused: paused,
    CanSeek: true,
    PlayMethod: p.playMethod,
    AudioStreamIndex: p.audioIndex,
    SubtitleStreamIndex: p.subtitleIndex,
    ...extra,
  }
}

/** URL of a text subtitle converted to WebVTT by the server. */
export function vttUrl(api: Api, p: Prepared, s: MediaStream): string | undefined {
  if (s.DeliveryUrl) return api.absolute(s.DeliveryUrl.replace(/\/Stream\.\w+/, '/Stream.vtt'))
  if (s.IsTextSubtitleStream)
    return api.url(`/Videos/${p.item.Id}/${p.source.Id}/Subtitles/${s.Index}/0/Stream.vtt`, { ApiKey: api.s.token })
  return undefined
}

export function streamLabel(s: MediaStream): string {
  return s.DisplayTitle || s.Title || [s.Language, s.Codec].filter(Boolean).join(' ') || t('player.track', { n: s.Index })
}

export interface Cue { start: number; end: number; text: string }

/** Minimal WebVTT parser (times in ms); enough for dialogue subtitles. */
export function parseVtt(text: string): Cue[] {
  const cues: Cue[] = []
  const blocks = text.replace(/\r/g, '').split(/\n\n+/)
  const toMs = (t: string) => {
    const p = t.trim().split(':')
    const sec = parseFloat(p.pop()!.replace(',', '.'))
    const min = parseInt(p.pop() || '0', 10)
    const hr = parseInt(p.pop() || '0', 10)
    return ((hr * 60 + min) * 60 + sec) * 1000
  }
  for (const b of blocks) {
    const lines = b.split('\n')
    const i = lines.findIndex((l) => l.includes('-->'))
    if (i < 0) continue
    const [a, z] = lines[i].split('-->')
    const body = lines.slice(i + 1).join('\n')
      .replace(/<(?!\/?(i|b|u)>)[^>]+>/g, '')   // keep only i/b/u tags
      .replace(/\{\\[^}]*\}/g, '')                // ASS override tags
      .trim()
    if (body) cues.push({ start: toMs(a), end: toMs(z.trim().split(/\s+/)[0]), text: body })
  }
  return cues
}

export interface Trick {
  width: number; height: number; cols: number; rows: number; count: number; interval: number
  tileUrl: (tile: number) => string
}

/** Jellyfin "trickplay" sprite sheets: thumbnails shown while scrubbing. */
export const trickplay = (api: Api, p: Prepared) => playerTrickplay(api, p.item, p.source.Id)
export function playerTrickplay(api: Api, item: Item, sourceId: string): Trick | null {
  const byWidth = item.Trickplay?.[sourceId] || (item.Trickplay ? Object.values(item.Trickplay)[0] : undefined)
  if (!byWidth) return null
  const widths = Object.keys(byWidth).map(Number).sort((a, b) => a - b)
  const w = widths.find((x) => x >= 320) || widths[widths.length - 1]
  const t = byWidth[String(w)]
  if (!t) return null
  return {
    width: t.Width, height: t.Height, cols: t.TileWidth, rows: t.TileHeight, count: t.ThumbnailCount, interval: t.Interval,
    tileUrl: (tile) => api.url(`/Videos/${item.Id}/Trickplay/${w}/${tile}.jpg`, { mediaSourceId: sourceId, ApiKey: api.s.token }),
  }
}

/** Background style that shows the thumbnail for a position (ms) from a sprite sheet. */
export function trickStyle(t: Trick, posMs: number, scale: number): Record<string, string> {
  const idx = Math.min(t.count - 1, Math.max(0, Math.floor(posMs / t.interval)))
  const per = t.cols * t.rows
  const tile = Math.floor(idx / per), within = idx % per
  const col = within % t.cols, row = Math.floor(within / t.cols)
  return {
    backgroundImage: `url("${t.tileUrl(tile)}")`,
    backgroundSize: `${t.cols * t.width * scale}px ${t.rows * t.height * scale}px`,
    backgroundPosition: `-${col * t.width * scale}px -${row * t.height * scale}px`,
    width: t.width * scale + 'px', height: t.height * scale + 'px',
  }
}
