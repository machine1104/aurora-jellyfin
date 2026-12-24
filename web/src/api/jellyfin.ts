import type { Item, ItemsResult, MediaSegment, PlaybackInfo, Session } from './types'
import { deviceId, deviceName } from '../platform'
import { t } from '../i18n'

export const APP_NAME = 'Aurora'
export const APP_VERSION = '1.1.1'
export const TICKS_PER_MS = 10000

const FIELDS = [
  'Overview', 'PrimaryImageAspectRatio', 'Genres', 'Taglines', 'MediaStreams',
  'ParentId', 'OfficialRating', 'CommunityRating', 'CriticRating', 'ChildCount', 'CanDelete', 'CanDownload',
].join(',')

/** What identifies a track across the episodes of a series: the order of the tracks can change, so not its number. */
export interface TrackChoice { lang: string; title?: string; forced?: boolean; sdh?: boolean }
export interface SeriesTracks { audio?: TrackChoice; sub?: TrackChoice | 'off' }

const IMAGE_FIELDS = 'Primary,Backdrop,Thumb,Logo'

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function normalizeServer(input: string): string {
  let s = input.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s
  if (!/:\d+$/.test(s.replace(/^https?:\/\//, '')) && s.startsWith('http://')) s += ':8096'
  return s
}

function authHeader(token?: string) {
  const parts = [
    `Client="${APP_NAME}"`,
    `Device="${deviceName().replace(/"/g, '')}"`,
    `DeviceId="${deviceId()}"`,
    `Version="${APP_VERSION}"`,
  ]
  if (token) parts.push(`Token="${token}"`)
  return 'MediaBrowser ' + parts.join(', ')
}

function qs(params: Record<string, unknown>): string {
  const p = new URLSearchParams()
  for (const k in params) {
    const v = params[k]
    if (v === undefined || v === null || v === '') continue
    p.set(k, String(v))
  }
  const s = p.toString()
  return s ? '?' + s : ''
}

async function request<T>(server: string, path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(server + path, {
    method: opts.method || 'GET',
    headers: {
      'Authorization': authHeader(opts.token),
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText}`)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/* ---------- Unauthenticated ---------- */

export function publicInfo(server: string) {
  return request<{ ServerName: string; Version: string; Id: string }>(server, '/System/Info/Public')
}

export async function login(server: string, username: string, password: string): Promise<Session> {
  const r = await request<any>(server, '/Users/AuthenticateByName', { method: 'POST', body: { Username: username, Pw: password } })
  return { server, token: r.AccessToken, userId: r.User.Id, userName: r.User.Name }
}

export async function quickConnectEnabled(server: string): Promise<boolean> {
  try { return !!(await request<boolean>(server, '/QuickConnect/Enabled')) } catch { return false }
}

export function quickConnectInitiate(server: string) {
  return request<{ Code: string; Secret: string }>(server, '/QuickConnect/Initiate', { method: 'POST' })
}

export async function quickConnectPoll(server: string, secret: string): Promise<boolean> {
  const r = await request<{ Authenticated: boolean }>(server, '/QuickConnect/Connect' + qs({ secret }))
  return !!r.Authenticated
}

export async function quickConnectLogin(server: string, secret: string): Promise<Session> {
  const r = await request<any>(server, '/Users/AuthenticateWithQuickConnect', { method: 'POST', body: { Secret: secret } })
  return { server, token: r.AccessToken, userId: r.User.Id, userName: r.User.Name }
}

/* ---------- Authenticated ---------- */

export class Api {
  constructor(public s: Session) {}

  private get<T>(path: string, params: Record<string, unknown> = {}) {
    return request<T>(this.s.server, path + qs(params), { token: this.s.token })
  }
  private post<T>(path: string, body?: unknown, params: Record<string, unknown> = {}) {
    return request<T>(this.s.server, path + qs(params), { method: 'POST', body, token: this.s.token })
  }
  private del<T>(path: string, params: Record<string, unknown> = {}) {
    return request<T>(this.s.server, path + qs(params), { method: 'DELETE', token: this.s.token })
  }

  logout() { return this.post('/Sessions/Logout').catch(() => undefined) }

  views() {
    return this.get<ItemsResult>('/UserViews', { userId: this.s.userId }).then((r) => r.Items)
  }

  resume(limit = 20) {
    return this.get<ItemsResult>('/UserItems/Resume', {
      userId: this.s.userId, limit, fields: FIELDS, mediaTypes: 'Video',
      enableImageTypes: IMAGE_FIELDS, imageTypeLimit: 1,
    }).then((r) => r.Items)
  }

  nextUp(limit = 20, seriesId?: string) {
    return this.get<ItemsResult>('/Shows/NextUp', {
      userId: this.s.userId, limit, seriesId, fields: FIELDS, enableResumable: false,
      enableImageTypes: IMAGE_FIELDS, imageTypeLimit: 1,
    }).then((r) => r.Items)
  }

  latest(parentId: string, limit = 24) {
    return this.get<Item[]>('/Items/Latest', {
      userId: this.s.userId, parentId, limit, fields: FIELDS, groupItems: true,
      enableImageTypes: IMAGE_FIELDS, imageTypeLimit: 1,
    })
  }

  items(params: Record<string, unknown>) {
    return this.get<ItemsResult>('/Items', {
      userId: this.s.userId, fields: FIELDS, enableImageTypes: IMAGE_FIELDS, imageTypeLimit: 1, ...params,
    })
  }

  item(id: string) {
    return this.get<Item>(`/Items/${id}`, { userId: this.s.userId, fields: FIELDS + ',People,MediaSources,Studios,Chapters,Trickplay,DateCreated' })
  }

  seasons(seriesId: string) {
    return this.get<ItemsResult>(`/Shows/${seriesId}/Seasons`, { userId: this.s.userId, fields: FIELDS }).then((r) => r.Items)
  }

  episodes(seriesId: string, seasonId?: string, startItemId?: string, limit?: number) {
    return this.get<ItemsResult>(`/Shows/${seriesId}/Episodes`, {
      userId: this.s.userId, seasonId, startItemId, limit, fields: FIELDS,
    }).then((r) => r.Items)
  }

  similar(id: string, limit = 16) {
    return this.get<ItemsResult>(`/Items/${id}/Similar`, { userId: this.s.userId, limit, fields: FIELDS }).then((r) => r.Items)
  }

  search(term: string, limit = 40) {
    return this.items({
      searchTerm: term, recursive: true, limit,
      includeItemTypes: 'Movie,Series,Episode,BoxSet',
    }).then((r) => r.Items)
  }

  setFavorite(id: string, fav: boolean) {
    return fav ? this.post(`/UserFavoriteItems/${id}`, undefined, { userId: this.s.userId })
      : this.del(`/UserFavoriteItems/${id}`, { userId: this.s.userId })
  }

  /** `at`: when it was watched, if not now (played without the server). */
  setPlayed(id: string, played: boolean, at?: string) {
    return played ? this.post(`/UserPlayedItems/${id}`, undefined, { userId: this.s.userId, datePlayed: at })
      : this.del(`/UserPlayedItems/${id}`, { userId: this.s.userId })
  }

  deleteItem(id: string) { return this.del(`/Items/${id}`) }

  /*
   * "Rimosso da Continua a guardare": titles the user dismissed. Kept on the Jellyfin server
   * (in this user's display preferences) so it is shared by every device, not inside the app.
   * Each entry is "id|date it was last played when dismissed": playing the title again (from any
   * client) changes that date, so it comes back by itself. (Entries saved by older versions are just the id.)
   */
  private prefs() { return this.get<any>('/DisplayPreferences/usersettings', { userId: this.s.userId, client: 'aurora' }) }
  private hiddenList(p: any): string[] {
    try { return JSON.parse(p.CustomPrefs?.['aurora.hiddenResume'] || '[]') } catch { return [] }
  }
  /** Test for "dismissed and not played since". */
  async hiddenResume(): Promise<(it: Item) => boolean> {
    const list = await this.prefs().then((p) => this.hiddenList(p)).catch(() => [] as string[])
    const at = new Map(list.map((x) => { const [id, date] = x.split('|'); return [id, date || ''] as [string, string] }))
    return (it) => at.has(it.Id) && at.get(it.Id) === (it.UserData?.LastPlayedDate || '')
  }
  async hideResume(id: string) {
    const it = await this.item(id)
    await this.changePref('aurora.hiddenResume', (p) =>
      this.hiddenList(p).filter((x) => x.split('|')[0] !== id).concat(id + '|' + (it.UserData?.LastPlayedDate || '')).slice(-100))
  }

  /** Change one of our values in the user's preferences. One at a time: each change rewrites them all. */
  private prefsQueue: Promise<unknown> = Promise.resolve()
  private changePref(key: string, value: (p: any) => unknown): Promise<void> {
    const run = this.prefsQueue.then(async () => {
      const p = await this.prefs()
      p.CustomPrefs = { ...(p.CustomPrefs || {}), [key]: JSON.stringify(value(p)) }
      await this.post('/DisplayPreferences/usersettings', p, { userId: this.s.userId, client: 'aurora' })
    })
    this.prefsQueue = run.catch(() => undefined)
    return run
  }

  /*
   * Audio and subtitle language chosen for a series: every episode starts with it. Also in the user's
   * preferences on the server, so it is the same on every device.
   */
  private allSeriesTracks(p: any): Record<string, SeriesTracks> {
    try { return JSON.parse(p.CustomPrefs?.['aurora.seriesTracks'] || '{}') } catch { return {} }
  }
  async seriesTracks(seriesId: string): Promise<SeriesTracks> {
    await this.prefsQueue   // a choice just made must be seen by the next episode
    return this.prefs().then((p) => this.allSeriesTracks(p)[seriesId] || {}).catch(() => ({}))
  }
  saveSeriesTracks(seriesId: string, change: SeriesTracks) {
    return this.changePref('aurora.seriesTracks', (p) => {
      const all = this.allSeriesTracks(p)
      const mine = { ...all[seriesId], ...change }
      delete all[seriesId]   // most recent last; the oldest go beyond 300 series
      return Object.fromEntries(Object.entries(all).slice(-299).concat([[seriesId, mine]]))
    })
  }

  /** Forget the resume point (removes the item from "Continua a guardare" without marking it watched). */
  clearProgress(id: string) {
    return this.post(`/UserItems/${id}/UserData`, { PlaybackPositionTicks: 0 }, { userId: this.s.userId })
  }

  /** Store a resume point reached without the server. */
  setPosition(id: string, ticks: number, at: string) {
    return this.post(`/UserItems/${id}/UserData`, { PlaybackPositionTicks: ticks, LastPlayedDate: at }, { userId: this.s.userId })
  }

  segments(id: string) {
    return this.get<{ Items: MediaSegment[] }>(`/MediaSegments/${id}`).then((r) => r.Items || []).catch(() => [] as MediaSegment[])
  }

  playbackInfo(id: string, profile: unknown, opts: { startTicks?: number; audioIndex?: number; subtitleIndex?: number; mediaSourceId?: string; maxBitrate?: number; noDirectPlay?: boolean } = {}) {
    return this.post<PlaybackInfo>(`/Items/${id}/PlaybackInfo`, {
      UserId: this.s.userId,
      DeviceProfile: profile,
      StartTimeTicks: opts.startTicks,
      AudioStreamIndex: opts.audioIndex,
      SubtitleStreamIndex: opts.subtitleIndex,
      MediaSourceId: opts.mediaSourceId,
      MaxStreamingBitrate: opts.maxBitrate || 120_000_000,
      EnableDirectPlay: !opts.noDirectPlay,
      EnableDirectStream: true,
      EnableTranscoding: true,
      AutoOpenLiveStream: true,
    })
  }

  /*
   * Playback reports go one at a time and the last word is always the stop: when a progress report and the stop
   * reach Jellyfin together, it sometimes keeps the older position (about 1 in 20) and the title resumes too early.
   */
  private inFlight: Promise<unknown> | null = null
  private waiting: Record<string, unknown> | null = null
  private stops = 0
  private send(path: string, body: Record<string, unknown>) {
    const sent: Promise<unknown> = this.post(path, body).catch(() => undefined).then(() => {
      if (this.inFlight !== sent) return
      this.inFlight = null
      const next = this.waiting
      this.waiting = null
      if (next) this.send('/Sessions/Playing/Progress', next)
    })
    this.inFlight = sent
  }
  reportStart(body: Record<string, unknown>) {
    this.waiting = null
    const stops = this.stops
    // After the previous title's stop, unless this one was closed meanwhile.
    Promise.race([this.pendingStop, new Promise((r) => setTimeout(r, 2000))]).then(() => { if (stops === this.stops) this.send('/Sessions/Playing', body) })
  }
  /** While one is on its way only the newest of the others is kept. */
  reportProgress(body: Record<string, unknown>) {
    if (this.inFlight) this.waiting = body
    else this.send('/Sessions/Playing/Progress', body)
  }
  /** The last "stopped" report still on its way: pages reload only after the server has saved the position. */
  pendingStop: Promise<unknown> = Promise.resolve()
  /** False if the server did not get it. */
  reportStop(body: Record<string, unknown>): Promise<boolean> {
    this.stops++
    this.waiting = null
    const before = this.inFlight
    this.inFlight = null
    const post = () => this.post('/Sessions/Playing/Stopped', body).then(() => true, () => false)
    let settled = !before
    if (before) before.then(() => { settled = true })
    const sent = Promise.race([before, new Promise((r) => setTimeout(r, 1500))]).then(() => {
      // The earlier report is stuck: it could still arrive after this one, so repeat the stop once it has.
      if (!settled) before!.then(post)
      return post()
    })
    this.pendingStop = sent
    return sent
  }
  stopEncoding(playSessionId: string) {
    return this.del('/Videos/ActiveEncodings', { deviceId: deviceId(), playSessionId }).catch(() => undefined)
  }

  /* ---------- URLs ---------- */

  url(path: string, params: Record<string, unknown> = {}) {
    return this.s.server + path + qs(params)
  }

  /** Direct play / direct stream URL of a media source. */
  streamUrl(itemId: string, source: { Id: string; Container?: string; ETag?: string }, playSessionId: string) {
    return this.url(`/Videos/${itemId}/stream`, {
      static: true, mediaSourceId: source.Id, playSessionId, deviceId: deviceId(),
      ApiKey: this.s.token, Tag: source.ETag,
    })
  }

  absolute(relativeUrl: string) {
    const u = this.s.server + relativeUrl
    return /[?&](api_key|ApiKey)=/i.test(u) ? u : u + (u.includes('?') ? '&' : '?') + 'ApiKey=' + this.s.token
  }

  image(id: string, type: string, opts: { tag?: string; width?: number; height?: number; quality?: number; index?: number } = {}) {
    const path = `/Items/${id}/Images/${type}` + (opts.index !== undefined ? `/${opts.index}` : '')
    return this.url(path, { tag: opts.tag, maxWidth: opts.width, maxHeight: opts.height, quality: opts.quality || 90 })
  }

  personImage(id: string, tag: string | undefined, width = 240) {
    return tag ? this.image(id, 'Primary', { tag, width }) : undefined
  }
}

/* ---------- Image helpers (pick the best artwork for a card) ---------- */

export function posterUrl(api: Api, it: Item, width = 360): string | undefined {
  if (it.Type === 'Episode' && it.SeriesId && it.SeriesPrimaryImageTag)
    return api.image(it.SeriesId, 'Primary', { tag: it.SeriesPrimaryImageTag, width })
  if (it.ImageTags?.Primary) return api.image(it.Id, 'Primary', { tag: it.ImageTags.Primary, width })
  return undefined
}

export function landscapeUrl(api: Api, it: Item, width = 720): string | undefined {
  if (it.Type === 'Episode' && it.ImageTags?.Primary) return api.image(it.Id, 'Primary', { tag: it.ImageTags.Primary, width })
  if (it.ImageTags?.Thumb) return api.image(it.Id, 'Thumb', { tag: it.ImageTags.Thumb, width })
  if (it.ParentThumbItemId && it.ParentThumbImageTag) return api.image(it.ParentThumbItemId, 'Thumb', { tag: it.ParentThumbImageTag, width })
  if (it.BackdropImageTags?.length) return api.image(it.Id, 'Backdrop', { tag: it.BackdropImageTags[0], width, index: 0 })
  if (it.ParentBackdropItemId && it.ParentBackdropImageTags?.length)
    return api.image(it.ParentBackdropItemId, 'Backdrop', { tag: it.ParentBackdropImageTags[0], width, index: 0 })
  if (it.ImageTags?.Primary) return api.image(it.Id, 'Primary', { tag: it.ImageTags.Primary, width })
  return undefined
}

export function backdropUrl(api: Api, it: Item, width = 1920): string | undefined {
  if (it.BackdropImageTags?.length) return api.image(it.Id, 'Backdrop', { tag: it.BackdropImageTags[0], width, index: 0, quality: 80 })
  if (it.ParentBackdropItemId && it.ParentBackdropImageTags?.length)
    return api.image(it.ParentBackdropItemId, 'Backdrop', { tag: it.ParentBackdropImageTags[0], width, index: 0, quality: 80 })
  return undefined
}

export function logoUrl(api: Api, it: Item, width = 800): string | undefined {
  if (it.ImageTags?.Logo) return api.image(it.Id, 'Logo', { tag: it.ImageTags.Logo, width })
  if (it.ParentLogoItemId && it.ParentLogoImageTag) return api.image(it.ParentLogoItemId, 'Logo', { tag: it.ParentLogoImageTag, width })
  return undefined
}

/* ---------- Formatting ---------- */

export function formatRuntime(ticks?: number): string {
  if (!ticks) return ''
  return formatMinutes(Math.round(ticks / TICKS_PER_MS / 60000))
}

/** "1 h 50 min" / "50 min" */
function formatMinutes(total: number): string {
  const h = Math.floor(total / 60), m = total % 60
  return h ? t('time.runtimeHours', { h, min: m }) : t('time.runtime', { min: m })
}

/** Time still to watch, e.g. "14 min" ('' if not started). */
export function remainingTime(it: Item): string {
  const pos = it.UserData?.PlaybackPositionTicks || 0
  if (!it.RunTimeTicks || !pos) return ''
  return formatMinutes(Math.max(1, Math.round((it.RunTimeTicks - pos) / TICKS_PER_MS / 60000)))
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0')
}

export function episodeLabel(it: Item): string {
  if (it.Type !== 'Episode') return ''
  const s = it.ParentIndexNumber, e = it.IndexNumber
  return (s !== undefined ? `S${s}` : '') + (e !== undefined ? ` E${e}` : '')
}

export function remainingLabel(it: Item): string {
  const pos = it.UserData?.PlaybackPositionTicks || 0
  if (!it.RunTimeTicks || !pos) return ''
  const left = Math.max(1, Math.round((it.RunTimeTicks - pos) / TICKS_PER_MS / 60000))
  return left >= 60 ? t('time.hoursLeft', { h: Math.floor(left / 60), min: left % 60 }) : t('time.minutesLeft', { min: left })
}

/** "Ends at 23:02" if started now (from the resume point, if any). */
export function endsAtLabel(it: Item): string {
  if (!it.RunTimeTicks) return ''
  const left = (it.RunTimeTicks - (it.UserData?.PlaybackPositionTicks || 0)) / TICKS_PER_MS
  const d = new Date(Date.now() + left)
  return t('time.endsAt', { time: `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` })
}

export function videoBadges(it: Item): string[] {
  const streams = it.MediaStreams || it.MediaSources?.[0]?.MediaStreams || []
  const v = streams.find((s) => s.Type === 'Video')
  const a = streams.filter((s) => s.Type === 'Audio')
  const out: string[] = []
  const is4k = (v?.Width || 0) >= 3800 || /4K|2160/i.test(v?.DisplayTitle || '')
  if (v?.Width || v?.DisplayTitle) out.push(is4k ? '4K' : (v?.Width || 0) >= 1200 || /1080|720/.test(v?.DisplayTitle || '') ? 'HD' : 'SD')
  const range = v?.VideoRangeType || v?.VideoRange
  if (range && /DOVI/i.test(range)) out.push('Dolby Vision')
  else if (range && /HDR10Plus/i.test(range)) out.push('HDR10+')
  else if (range && /HDR|HLG/i.test(range)) out.push('HDR')
  if (a.some((s) => /truehd|atmos/i.test((s.Codec || '') + (s.DisplayTitle || '')))) out.push('Dolby Atmos')
  else if (a.some((s) => (s.Channels || 0) >= 6)) out.push('5.1')
  if (streams.some((s) => s.Type === 'Subtitle')) out.push('CC')
  return out
}

/** Descriptions from metadata providers can carry HTML (<br>, <i>…): show them as plain text. */
export function plainText(s?: string | null): string {
  return (s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s{2,}/g, ' ').trim()
}
