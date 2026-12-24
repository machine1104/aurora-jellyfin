/**
 * Titles kept on the device (tablets and phones). The native shell stores the files and downloads them in the
 * background; here we decide what to download, list it, and keep the watching position while there is no server.
 */
import { useEffect, useState } from 'preact/hooks'
import type { Api } from './api/jellyfin'
import { backdropUrl, landscapeUrl, logoUrl, posterUrl, TICKS_PER_MS } from './api/jellyfin'
import { deviceProfile, downloadProfile } from './api/profile'
import type { Item, MediaSegment, MediaSource, MediaStream, Session } from './api/types'
import { isHandheld, native, onNative } from './platform'
import { findPicked, findTrack, playerTrickplay, type PickedTrack } from './screens/playback'
import { t } from './i18n'

export type Quality = 'original' | '1080' | '720' | '480'
interface Reduced { q: Quality; width: number; height: number; bitrate: number }
export const REDUCED: Reduced[] = [
  { q: '1080', width: 1920, height: 1080, bitrate: 5_000_000 },
  { q: '720', width: 1280, height: 720, bitrate: 2_500_000 },
  { q: '480', width: 854, height: 480, bitrate: 1_200_000 },
]

/** What we ask the shell to store. It gives it back in the list, with the state added. */
interface DownloadRequest {
  key: string
  id: string
  userId: string
  server: string
  url: string
  hls: boolean
  title: string
  quality: Quality
  estBytes: number
  addedAt: number
  item: Item
  sourceId: string
  streams: MediaStream[]
  audioIndex?: number
  /** That audio was picked by hand when downloading. */
  audioPicked?: boolean
  subtitleIndex: number
  segments: MediaSegment[]
  subs: { index: number; file: string }[]
  trick?: { width: number; height: number; cols: number; rows: number; count: number; interval: number }
  /** Small files fetched next to the video: artwork, subtitles, scrubbing previews. */
  assets: { name: string; url: string }[]
}
export type DownloadState = 'queued' | 'waiting' | 'downloading' | 'paused' | 'done' | 'failed'
export interface Download extends DownloadRequest {
  state: DownloadState
  percent: number
  bytes: number
  /** Folder of the small files, and which ones are there. */
  dir: string
  files: string[]
}

export const canDownload = isHandheld
export const keyOf = (s: Session, itemId: string) => s.userId + '_' + itemId

/* ---------- The list, always up to date ---------- */

let list: Download[] = []
const watchers = new Set<() => void>()
const changed = () => watchers.forEach((f) => f())

function reload() {
  try { list = JSON.parse(native!.downloads()) } catch { list = [] }
  list.sort((a, b) => a.addedAt - b.addedAt)
  changed()
}
if (canDownload) {
  reload()
  onNative('downloads', (d: { live?: Record<string, { state: DownloadState; percent: number; bytes: number }> }) => {
    if (!d.live) { reload(); return }
    list = list.map((x) => (d.live![x.key] ? { ...x, ...d.live![x.key] } : x))
    changed()
  })
}

export const downloadsOf = (s: Session) => list.filter((d) => d.userId === s.userId && d.server === s.server)
export const findDownload = (s: Session, itemId: string) => list.find((d) => d.key === keyOf(s, itemId) && d.server === s.server)

export function useDownloads(s: Session): Download[] {
  const [, set] = useState(0)
  useEffect(() => {
    const f = () => set((n) => n + 1)
    watchers.add(f)
    return () => { watchers.delete(f) }
  }, [])
  return downloadsOf(s)
}

export const pause = (d: Download) => native!.downloadAction(d.key, 'pause')
export const resume = (d: Download) => native!.downloadAction(d.key, 'resume')
export function remove(d: Download) {
  native!.downloadAction(d.key, 'remove')
  const p = positions()
  // A position the server doesn't have yet is still worth sending.
  if (p[d.key] && !p[d.key].pending) { delete p[d.key]; savePositions(p) }
}
export function freeSpace(): number {
  try { return JSON.parse(native!.storage()).free } catch { return 0 }
}

/** Address of a stored picture for the WebView (undefined if it didn't arrive). */
export const localImage = (d: Download, name: string) =>
  d.files.includes(name) ? `/downloads/${d.key}/${name}` : undefined
/** The same file for the native player. */
export const localFile = (d: Download, name: string) => `file://${d.dir}/${name}`

/* ---------- Starting a download ---------- */

export const originalSource = (it: Item): MediaSource | undefined => it.MediaSources?.[0]

/** Rough size; the reduced ones are bitrate × length, so they can come out smaller. */
export function estimate(it: Item, q: Quality): number {
  const src = originalSource(it)
  if (q === 'original') return src?.Size || 0
  const r = REDUCED.find((x) => x.q === q)!
  return Math.round(((it.RunTimeTicks || 0) / 1e7) * (r.bitrate + 192_000) / 8)
}
/** Reduced qualities worth offering: clearly lighter than the file. */
export function qualitiesFor(items: Item[]): Quality[] {
  const size = (q: Quality) => items.reduce((n, it) => n + estimate(it, q), 0)
  const full = size('original')
  return ['original', ...REDUCED.filter((r) => !full || size(r.q) < full * 0.85).map((r) => r.q)]
}

export const textSubs = (streams: MediaStream[]) => streams.filter((s) => s.Type === 'Subtitle' && s.IsTextSubtitleStream)

export async function startDownload(api: Api, id: string, q: Quality, audioWant?: PickedTrack, audioPicked = false) {
  const full = await api.item(id)
  const src = originalSource(full)
  if (!src) throw new Error('NoMediaSource')
  const want = full.Type === 'Episode' && full.SeriesId ? await api.seriesTracks(full.SeriesId) : {}
  const audios = (src.MediaStreams || []).filter((s) => s.Type === 'Audio')
  const wanted = audioWant && findPicked(audios, audioWant)
  const audio = wanted
    || (want.audio && findTrack(audios, want.audio)) || audios.find((s) => s.Index === src.DefaultAudioStreamIndex) || audios[0]

  const reduced = REDUCED.find((r) => r.q === q)
  const info = await api.playbackInfo(id, reduced ? downloadProfile(reduced.width, reduced.bitrate) : deviceProfile(), {
    audioIndex: audio?.Index, mediaSourceId: src.Id,
    maxBitrate: reduced ? reduced.bitrate + 192_000 : 1_000_000_000, noDirectPlay: !!reduced,
  })
  const source = info.MediaSources?.[0]
  if (info.ErrorCode || !source) throw new Error(info.ErrorCode || 'NoMediaSource')
  // The file as it is, when this device can play it; else converted by the server only where needed (e.g. the audio).
  const direct = !reduced && !!source.SupportsDirectPlay
  if (!direct && !source.TranscodingUrl) throw new Error('NoCompatibleStream')
  // main.m3u8 lists the pieces of one quality; the master list would add alternative versions.
  const url = direct ? api.streamUrl(id, source, info.PlaySessionId) : api.absolute(source.TranscodingUrl!.replace('/master.m3u8', '/main.m3u8'))

  const all = src.MediaStreams || []
  const subsToFetch = textSubs(all).filter((s) => !direct || s.IsExternal)
  const subs = subsToFetch.map((s) => ({ index: s.Index, file: `sub-${s.Index}.${/^(ass|ssa)$/i.test(s.Codec || '') ? 'ass' : 'srt'}` }))
  const streams = direct ? all.filter((s) => s.Type !== 'EmbeddedImage')
    : [...all.filter((s) => s.Type === 'Video'), ...(audio ? [audio] : []), ...subsToFetch.map((s) => ({ ...s, IsExternal: true }))]

  const kept = streams.filter((s) => s.Type === 'Subtitle')
  const sub = want.sub === 'off' ? undefined : want.sub ? findTrack(kept, want.sub) : kept.find((s) => s.Index === src.DefaultSubtitleStreamIndex)

  const assets: DownloadRequest['assets'] = []
  const add = (name: string, u?: string) => { if (u) assets.push({ name, url: u }) }
  add('poster.jpg', posterUrl(api, full, 400))
  add('landscape.jpg', landscapeUrl(api, full, 720))
  add('backdrop.jpg', backdropUrl(api, full, 1600))
  add('logo.png', logoUrl(api, full, 600))
  for (const s of subs) add(s.file, api.url(`/Videos/${id}/${src.Id}/Subtitles/${s.index}/0/Stream.${s.file.split('.')[1]}`, { ApiKey: api.s.token }))
  const tp = playerTrickplay(api, full, src.Id)
  if (tp) for (let i = 0; i < Math.ceil(tp.count / (tp.cols * tp.rows)); i++) add(`trick-${i}.jpg`, tp.tileUrl(i))

  const item: Item = { ...full, People: undefined, MediaSources: undefined, MediaStreams: undefined, Trickplay: undefined }
  const req: DownloadRequest = {
    key: keyOf(api.s, id), id, userId: api.s.userId, server: api.s.server, url, hls: !direct,
    title: full.Type === 'Episode' ? `${full.SeriesName} · ${full.Name}` : full.Name,
    quality: q, estBytes: estimate(full, q), addedAt: Date.now(),
    item, sourceId: src.Id, streams, audioIndex: audio?.Index, audioPicked: audioPicked && !!wanted, subtitleIndex: sub ? sub.Index : -1,
    segments: await api.segments(id), subs, assets,
    trick: tp ? { width: tp.width, height: tp.height, cols: tp.cols, rows: tp.rows, count: tp.count, interval: tp.interval } : undefined,
  }
  native!.download(JSON.stringify(req))
}

/* ---------- Audio changed in the player ---------- */

const AUDIO_KEY = 'aurora.offlineAudio'
type PickedAudio = Record<string, { track: PickedTrack; at: number }>
const pickedAudio = (): PickedAudio => { try { return JSON.parse(localStorage.getItem(AUDIO_KEY) || '{}') } catch { return {} } }
const audioKey = (d: Download) => d.userId + '_' + (d.item.SeriesId || d.id)

/** Watching a downloaded title, another audio was picked: it holds for the title, or for the whole series. */
export function noteAudioPicked(d: Download, track: PickedTrack) {
  const all = pickedAudio()
  delete all[audioKey(d)]   // most recent last
  localStorage.setItem(AUDIO_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-299).concat([[audioKey(d), { track, at: Date.now() }]]))))
}
/** …unless the title was downloaded after that, with an audio of its own. */
export function audioPickedFor(d: Download): PickedTrack | undefined {
  const p = d.audioPicked ? pickedAudio()[audioKey(d)] : undefined
  return p && p.at > d.addedAt ? p.track : undefined
}

/* ---------- Position while away from the server ---------- */

interface Position { id: string; userId: string; server: string; ms: number; runtimeMs: number; at: string; pending: boolean }
const POS_KEY = 'aurora.offlinePositions'
function positions(): Record<string, Position> {
  try { return JSON.parse(localStorage.getItem(POS_KEY) || '{}') } catch { return {} }
}
const savePositions = (p: Record<string, Position>) => localStorage.setItem(POS_KEY, JSON.stringify(p))

const isWatched = (p: { ms: number; runtimeMs: number }) => p.runtimeMs > 0 && p.ms >= p.runtimeMs * 0.9

/** Note where playback of a downloaded title is. `pending`: the server doesn't know yet. */
export function notePosition(d: Download, ms: number, pending: boolean) {
  const all = positions()
  all[d.key] = { id: d.id, userId: d.userId, server: d.server, ms, runtimeMs: (d.item.RunTimeTicks || 0) / TICKS_PER_MS, at: new Date().toISOString(), pending }
  savePositions(all)
}

/** The stored title with the latest known position. */
export function localItem(d: Download): Item {
  const p = positions()[d.key]
  const ud = d.item.UserData || {}
  if (!p || (!p.pending && ud.LastPlayedDate && ud.LastPlayedDate > p.at)) return d.item
  const watched = isWatched(p)
  return { ...d.item, UserData: { ...ud, Played: watched || ud.Played, PlaybackPositionTicks: watched ? 0 : Math.round(p.ms * TICKS_PER_MS),
    PlayedPercentage: watched || !p.runtimeMs ? 0 : (p.ms / p.runtimeMs) * 100 } }
}

/** Send the server what was watched without it. If the title was played elsewhere later, that one counts. */
export async function syncPositions(api: Api): Promise<number> {
  let sent = 0
  for (const [key, p] of Object.entries(positions())) {
    if (!p.pending || p.userId !== api.s.userId || p.server !== api.s.server) continue
    try {
      const it = await api.item(p.id)
      const last = it.UserData?.LastPlayedDate
      if (!last || new Date(last).getTime() < new Date(p.at).getTime()) {
        if (isWatched(p)) await api.setPlayed(p.id, true, p.at)
        else await api.setPosition(p.id, Math.round(p.ms * TICKS_PER_MS), p.at)
        sent++
      }
    } catch (e: any) {
      if (!e || e.status !== 404) continue   // still unreachable: next time (404: no longer on the server)
    }
    const all = positions()
    // Not if it was played again while we were sending.
    if (all[key] && all[key].at === p.at) { all[key].pending = false; savePositions(all) }
  }
  return sent
}

/** Refresh watched state and position of the stored titles from the server. */
export async function refreshStored(api: Api) {
  const mine = downloadsOf(api.s)
  if (!mine.length) return
  const all = positions()
  const r = await api.items({ ids: mine.map((d) => d.id).join(',') })
  for (const it of r.Items) {
    const d = mine.find((x) => x.id === it.Id)
    if (d) d.item = { ...d.item, UserData: it.UserData }
    const p = all[keyOf(api.s, it.Id)]
    if (p && !p.pending) delete all[keyOf(api.s, it.Id)]   // the server's own is the current one
  }
  savePositions(all)
  changed()
}

/** Next episode of the same series among the downloads (only the one right after). */
export function nextStored(d: Download): Download | null {
  const pos = (x: Download) => (x.item.ParentIndexNumber || 0) * 10000 + (x.item.IndexNumber || 0)
  if (d.item.Type !== 'Episode') return null
  return downloadsOf({ userId: d.userId, server: d.server } as Session)
    .filter((x) => x.state === 'done' && x.item.SeriesId === d.item.SeriesId && pos(x) > pos(d))
    .sort((a, b) => pos(a) - pos(b))[0] || null
}

/* ---------- Is the server there? ---------- */

let away = false
export const isOffline = () => away
export function setOffline(on: boolean) { away = on }

export function formatBytes(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + ' GB'
  return Math.max(0, Math.round(n / 1e6)) + ' MB'
}
export const qualityLabel = (q: Quality) => (q === 'original' ? t('dl.original') : q + 'p')
