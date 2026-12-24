import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { Api } from './api/jellyfin'
import type { Item, Session } from './api/types'

export type Route =
  | { name: 'home' }
  | { name: 'library'; view: Item }
  | { name: 'search' }
  | { name: 'settings' }
  | { name: 'downloads' }
  | { name: 'details'; id: string }
  | { name: 'player'; id: string; startMs?: number; fromStart?: boolean }

export interface Settings {
  language: string            // code of a file in i18n/ (en, it, …)
  maxBitrate: number          // bits per second, 0 = automatic
  subtitlesByDefault: boolean
  autoplayNext: boolean
  navSound: boolean
  screensaver: boolean
  downloadWifiOnly: boolean   // tablets
  subtitleDelayMs: number     // shows subtitles later (+) or earlier (−) in the TV's own player (LG)
}

export const defaultSettings: Settings = { language: 'en', maxBitrate: 0, subtitlesByDefault: false, autoplayNext: true, navSound: false, screensaver: true, downloadWifiOnly: true, subtitleDelayMs: 0 }

/** A list to pick one value from. */
export interface Choice { title: string; options: string[]; selected: number; onPick: (index: number) => void }

export interface AppCtx {
  api: Api
  session: Session
  views: Item[]
  settings: Settings
  setSettings: (s: Settings) => void
  push: (r: Route) => void
  replaceBase: (r: Route) => void
  back: () => void
  logout: () => void
  toast: (msg: string) => void
  /** Increments whenever watch state may have changed (after playback, etc.). */
  refreshKey: number
  bumpRefresh: () => void
  baseRoute: Route
  /** Opens the context menu (watched, favorite, delete…) for an item. */
  openMenu: (item: Item, opts?: { confirmDelete?: boolean; inResume?: boolean }) => void
  /** Tablets: choose the quality and download these titles. */
  openDownload: (items: Item[], title: string) => void
  /** Opens a list to pick one value from. */
  choose: (c: Choice) => void
  /** The server can't be reached: only what is on the device works. */
  offline: boolean
  retryServer: () => void
  switchProfile: () => void
  addProfile: () => void
  accountCount: number
}

export const Ctx = createContext<AppCtx>(null as unknown as AppCtx)
export const useApp = () => useContext(Ctx)

export const sameAccount = (a: Session, b: Session) => a.server === b.server && a.userId === b.userId

/** Saved accounts (profiles). Migrates the single session of older versions. */
export function loadAccounts(): Session[] {
  try {
    const list = JSON.parse(localStorage.getItem('aurora.accounts') || 'null')
    if (Array.isArray(list)) return list
    const old = JSON.parse(localStorage.getItem('aurora.session') || 'null')
    return old ? [old] : []
  } catch { return [] }
}
export function saveAccounts(list: Session[]) {
  localStorage.setItem('aurora.accounts', JSON.stringify(list))
  localStorage.removeItem('aurora.session')
}
export function loadSettings(): Settings {
  try { return { ...defaultSettings, ...JSON.parse(localStorage.getItem('aurora.settings') || '{}') } } catch { return defaultSettings }
}
export function saveSettings(s: Settings) { localStorage.setItem('aurora.settings', JSON.stringify(s)) }

