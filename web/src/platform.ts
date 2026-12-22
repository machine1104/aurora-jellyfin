/** Host detection and the bridge to the Android TV shell. */

export interface NativeBridge {
  deviceName(): string
  deviceId(): string
  /** JSON: { video: string[], audio: string[], hdr: string[] } */
  codecs(): string
  /** JSON: NativePlayRequest */
  play(json: string): void
  /** Starts UDP discovery; answers via window.__aurora.onNative('servers', json) */
  discover(): void
  exit(): void
  /** False on tablets and phones. Missing in older versions of the shell (TV only). */
  isTv?(): boolean

  /* Downloads (tablets and phones only) */
  /** Files to keep on the device: JSON of offline.ts DownloadRequest */
  download(json: string): void
  /** Every download with its state: JSON array */
  downloads(): string
  downloadAction(key: string, action: 'pause' | 'resume' | 'remove'): void
  /** JSON: { free: bytes } */
  storage(): string
  setWifiOnly(on: boolean): void
}

export interface NativePlayRequest {
  itemId: string
  url: string
  title: string
  subtitle?: string
  startMs: number
  /** External subtitle files the player can side-load */
  subtitles: { url: string; language?: string; label: string; mime: string; selected: boolean }[]
  /** No subtitles at start */
  textOff: boolean
  /** Preferred language of an embedded subtitle chosen by default */
  textLanguage?: string
  /** Skippable segments in ms */
  segments: { type: string; startMs: number; endMs: number }[]
  /** Text for the "next episode" hint shown near the end, if any */
  nextTitle?: string
  nextImage?: string
  /** Tracks to start with, as positions in the file's list, and how many the server knows of. */
  audioTrack?: number
  audioCount?: number
  textTrack?: number
  textCount?: number
  /** Language of the interface (en, it, …) and the texts the native player shows. */
  lang?: string
  labels?: Record<string, string>
  /** The files are in the app's downloads. */
  local?: boolean
  /** Start without showing the controls (next episode). */
  quiet?: boolean
  /** Chapters (name, start in ms): bar segments and the chapter strip */
  chapterItems?: { name: string; ms: number }[]
  /** Trickplay sprite sheets for the scrubbing preview */
  trickplay?: { urlTemplate: string; width: number; height: number; cols: number; rows: number; count: number; interval: number }
}

declare global {
  interface Window {
    AuroraNative?: NativeBridge
    __aurora?: {
      back: () => boolean
      onNative: (event: string, json: string) => void
    }
  }
}

export const native: NativeBridge | undefined = window.AuroraNative
export const isAndroid = !!native
/** Android tablet or phone: touch first, can keep titles on the device. */
export const isHandheld = !!native && typeof native.isTv === 'function' && !native.isTv()
export const isWebOS = /Web0S|webOS/i.test(navigator.userAgent)

type Listener = (data: any) => void
const listeners: Record<string, Listener[]> = {}

export function onNative(event: string, fn: Listener): () => void {
  ;(listeners[event] = listeners[event] || []).push(fn)
  return () => { listeners[event] = (listeners[event] || []).filter((f) => f !== fn) }
}

let backHandler: () => boolean = () => false
export function setBackHandler(fn: () => boolean) { backHandler = fn }

window.__aurora = {
  back: () => backHandler(),
  onNative: (event, json) => {
    let data: any = null
    try { data = JSON.parse(json) } catch { data = json }
    ;(listeners[event] || []).slice().forEach((fn) => fn(data))
  },
}

export function deviceName(): string {
  if (native) return native.deviceName()
  if (isWebOS) return 'LG webOS TV'
  return 'Browser'
}

export function deviceId(): string {
  if (native) return native.deviceId()
  let id = localStorage.getItem('aurora.deviceId')
  if (!id) {
    id = 'aurora-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
    localStorage.setItem('aurora.deviceId', id)
  }
  return id
}

export function exitApp() {
  if (native) native.exit()
  else if (isWebOS) {
    const w = window as any
    if (w.webOS?.platformBack) w.webOS.platformBack()
    else window.close()
  }
}

/** Keys the remote sends for "back" on each platform. */
export function isBackKey(e: KeyboardEvent): boolean {
  return e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.keyCode === 461 || e.keyCode === 10009
}
