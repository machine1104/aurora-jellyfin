import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Api } from './api/jellyfin'
import type { Item, Session } from './api/types'
import { ensureFocus, focusEl, focusFirst, focusSpot, setNavSound, spotOf, startNavigation, type Spot } from './nav/focus'
import { exitApp, isHandheld, native, setBackHandler } from './platform'
import { canDownload, setOffline as noteOffline, syncPositions } from './offline'
import { Icon } from './components/Icon'
import { Ctx, loadAccounts, loadSettings, saveAccounts, saveSettings, sameAccount, type AppCtx, type Choice, type Route, type Settings } from './store'
import { Login } from './screens/Login'
import { Home } from './screens/Home'
import { Library } from './screens/Library'
import { Details } from './screens/Details'
import { Search } from './screens/Search'
import { SettingsScreen } from './screens/Settings'
import { Player } from './screens/Player'
import { Downloads } from './screens/Downloads'
import { ChoiceSheet } from './components/ChoiceSheet'
import { DownloadSheet } from './components/DownloadSheet'
import { ItemMenu } from './components/ItemMenu'
import { Screensaver } from './components/Screensaver'
import { Profiles } from './screens/Profiles'
import { setLanguage, t } from './i18n'

interface Entry { key: number; route: Route; lastFocus?: Spot | null }
let keySeq = 1

const SAVER_MS = 4 * 60 * 1000

export function App() {
  const [accounts, setAccountsState] = useState<Session[]>(loadAccounts)
  // One account: straight in. More than one: "Chi sta guardando?" first.
  const [session, setSession] = useState<Session | null>(() => (accounts.length === 1 ? accounts[0] : null))
  const [adding, setAdding] = useState(false)
  const setAccounts = (a: Session[]) => { saveAccounts(a); setAccountsState(a) }

  if (adding || accounts.length === 0) {
    return <Login
      onLogin={(s) => { setAccounts(accounts.filter((a) => !sameAccount(a, s)).concat(s)); setSession(s); setAdding(false) }}
      onCancel={accounts.length ? () => setAdding(false) : undefined} />
  }
  if (!session) return <Profiles accounts={accounts} onPick={setSession} onAdd={() => setAdding(true)} />
  return <Main key={session.server + session.userId} session={session} accounts={accounts}
    onLogout={() => { const rest = accounts.filter((a) => !sameAccount(a, session)); setAccounts(rest); setSession(rest.length === 1 ? rest[0] : null) }}
    onSwitch={() => setSession(null)}
    onAdd={() => setAdding(true)} />
}

function Main({ session, accounts, onLogout, onSwitch, onAdd }: {
  session: Session; accounts: Session[]; onLogout: () => void; onSwitch: () => void; onAdd: () => void
}) {
  const api = useMemo(() => new Api(session), [session])
  const [views, setViews] = useState<Item[]>([])
  const [stack, setStack] = useState<Entry[]>([{ key: keySeq++, route: { name: 'home' } }])
  const [settings, setSettingsState] = useState<Settings>(loadSettings)
  setLanguage(settings.language)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const stackRef = useRef(stack)
  stackRef.current = stack
  const exitArmed = useRef(0)
  const pendingFocus = useRef<Spot | null | undefined>(undefined)
  const [menuItem, setMenuItem] = useState<Item | null>(null)
  const [menuConfirm, setMenuConfirm] = useState(false)
  const [menuInResume, setMenuInResume] = useState(false)
  const menuRef = useRef<Item | null>(null)
  menuRef.current = menuItem
  const menuReturn = useRef<HTMLElement | null>(null)

  // Screensaver after a few idle minutes (never during playback).
  const [saver, setSaver] = useState(false)
  const saverRef = useRef(false)
  saverRef.current = saver
  const rearmSaver = useRef<() => void>(() => {})
  useEffect(() => {
    setNavSound(settings.navSound)
    if (!settings.screensaver || isHandheld) return   // a tablet turns its screen off by itself
    let timer = 0
    const arm = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const top = stackRef.current[stackRef.current.length - 1]
        if (top.route.name !== 'player') setSaver(true)
        else arm()
      }, SAVER_MS)
    }
    const onKey = (e: KeyboardEvent) => {
      if (saverRef.current) { e.preventDefault(); e.stopImmediatePropagation(); setSaver(false) }
      arm()
    }
    // Coming back from the Android player (or the TV waking up) counts as activity: the WebView's timers were
    // frozen meanwhile and would otherwise fire at once.
    const onVisible = () => { if (!document.hidden) arm() }
    rearmSaver.current = arm
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey as any, true)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    arm()
    return () => {
      clearTimeout(timer); rearmSaver.current = () => {}
      window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey as any, true)
      document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible)
    }
  }, [settings.screensaver, settings.navSound])
  // Every change of screen (leaving the player included) restarts the count.
  useEffect(() => { setSaver(false); rearmSaver.current() }, [stack])

  function openMenu(item: Item, opts: { confirmDelete?: boolean; inResume?: boolean } = {}) {
    menuReturn.current = document.activeElement as HTMLElement
    setMenuConfirm(!!opts.confirmDelete)
    setMenuInResume(!!opts.inResume)
    setMenuItem(item)
  }
  function closeMenu() {
    setMenuItem(null)
    const el = menuReturn.current
    requestAnimationFrame(() => { if (el && el.isConnected) focusEl(el, { instant: true }) })
  }
  function onItemChanged(item: Item, deleted?: boolean) {
    setRefreshKey((k) => k + 1)
    if (!deleted) return
    // Leave pages that showed the deleted item.
    const cur = stackRef.current
    const keep = cur.filter((e, i) => i === 0 || !(e.route.name === 'details' && e.route.id === item.Id))
    if (keep.length !== cur.length) {
      pendingFocus.current = keep[keep.length - 1].lastFocus
      setStack(keep)
    }
  }

  // Tablets away from home: if the server doesn't answer, go to what is on the device and keep looking for it.
  const [offline, setOffline] = useState(false)
  const offlineRef = useRef(false)
  const connect = useRef(async (_quiet?: boolean) => {})
  connect.current = async (quiet = false) => {
    const setAway = (on: boolean) => { offlineRef.current = on; noteOffline(on); setOffline(on) }
    try {
      const v = api.views()
      const late = new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), canDownload ? 6000 : 60000))
      setViews(await Promise.race([v, late]))
      if (offlineRef.current) { setAway(false); toast(t('dl.backOnline')) }
      if (canDownload) syncPositions(api).then((n) => { if (n) setRefreshKey((k) => k + 1) })
    } catch (e: any) {
      if (e && e.status === 401) { onLogout(); return }
      if (!quiet) toast(t('app.cannotReachServer'))
      if (!canDownload || offlineRef.current) return
      setAway(true)
      const cur = stackRef.current
      if (cur.length === 1 && cur[0].route.name !== 'settings') replaceBase({ name: 'downloads' })
    }
  }
  useEffect(() => { connect.current() }, [api])
  useEffect(() => {
    if (!canDownload) return
    const id = window.setInterval(() => { if (offlineRef.current && !document.hidden) connect.current(true) }, 15000)
    const again = () => { if (!document.hidden) connect.current(true) }
    window.addEventListener('online', again)
    window.addEventListener('offline', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      clearInterval(id)
      window.removeEventListener('online', again); window.removeEventListener('offline', again); document.removeEventListener('visibilitychange', again)
    }
  }, [api])
  useEffect(() => { if (canDownload) native!.setWifiOnly(settings.downloadWifiOnly) }, [settings.downloadWifiOnly])

  const [dl, setDl] = useState<{ items: Item[]; title: string } | null>(null)
  const dlRef = useRef(dl)
  dlRef.current = dl

  const [choice, setChoice] = useState<Choice | null>(null)
  const choiceRef = useRef(choice)
  choiceRef.current = choice
  const choiceReturn = useRef<HTMLElement | null>(null)
  function choose(c: Choice) {
    choiceReturn.current = document.activeElement as HTMLElement
    setChoice(c)
  }
  function closeChoice() {
    setChoice(null)
    const el = choiceReturn.current
    requestAnimationFrame(() => { if (el && el.isConnected) focusEl(el, { instant: true }) })
  }

  const toastTimer = useRef<number | undefined>(undefined)
  function toast(msg: string) {
    setToastMsg(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 2800)
  }

  function push(route: Route) {
    const cur = stackRef.current
    // From the context menu, the place to come back to is the card it was opened on.
    const a = document.activeElement as HTMLElement | null
    const from = a && a.closest('.menu-layer') ? menuReturn.current : a
    cur[cur.length - 1].lastFocus = from && from !== document.body ? spotOf(from) : null
    pendingFocus.current = null
    setStack([...cur, { key: keySeq++, route }])
  }

  function replaceBase(route: Route) {
    pendingFocus.current = undefined
    setStack([{ key: keySeq++, route }])
  }

  function back() {
    if (choiceRef.current) { closeChoice(); return }
    if (dlRef.current) { setDl(null); return }
    if (menuRef.current) { closeMenu(); return }
    if (document.querySelector('.sidebar-layer')) { window.dispatchEvent(new Event('aurora-close-sidebar')); return }
    const cur = stackRef.current
    if (cur.length > 1) {
      const leaving = cur[cur.length - 1]
      if (leaving.route.name === 'player') {
        // Reload once the server has stored where playback stopped (the player reports it as it closes).
        window.setTimeout(() => {
          Promise.race([api.pendingStop, new Promise((r) => setTimeout(r, 2500))]).then(() => setRefreshKey((k) => k + 1))
        }, 80)
      }
      const next = cur.slice(0, -1)
      pendingFocus.current = next[next.length - 1].lastFocus
      setStack(next)
      return
    }
    if (cur[0].route.name !== 'home' && !(offlineRef.current && cur[0].route.name === 'downloads')) { replaceBase({ name: offlineRef.current ? 'downloads' : 'home' }); return }
    const now = Date.now()
    if (now - exitArmed.current < 2500) { exitApp(); return }
    exitArmed.current = now
    toast(t('app.backAgainToExit'))
  }

  // Restore or set focus as soon as the visible screen changes. At once, not a frame later: meanwhile ensureFocus
  // could pick the menu button and send the page to the top.
  useLayoutEffect(() => {
    const target = pendingFocus.current
    pendingFocus.current = undefined
    if (target && focusSpot(target)) return
    const screens = document.querySelectorAll('.screen')
    const top = screens[screens.length - 1]
    if (top) focusFirst(top)
  }, [stack])

  useEffect(() => {
    startNavigation(() => window.__aurora!.back())
    setBackHandler(() => { back(); return true })
    const id = window.setInterval(ensureFocus, 200)
    return () => clearInterval(id)
  }, [])

  const ctx: AppCtx = {
    api, session, views, settings,
    setSettings: (s) => { saveSettings(s); setSettingsState(s) },
    push, replaceBase, back,
    logout: () => { api.logout(); onLogout() },
    switchProfile: onSwitch,
    addProfile: onAdd,
    accountCount: accounts.length,
    toast,
    refreshKey,
    bumpRefresh: () => setRefreshKey((k) => k + 1),
    baseRoute: stack[0].route,
    openMenu,
    openDownload: (items, title) => setDl({ items, title }),
    choose,
    offline,
    retryServer: () => { connect.current() },
  }

  return (
    <Ctx.Provider value={ctx}>
      {stack.map((e, i) => (
        <div key={e.key} class={'screen' + (i ? ' over' : '')} style={{ display: i === stack.length - 1 ? 'block' : 'none' }}>
          {renderRoute(e.route, i === stack.length - 1)}
        </div>
      ))}
      {stack.length > 1 && stack[stack.length - 1].route.name !== 'player' ? (
        <button class="touch-back" onClick={back} aria-label={t('app.back')}><Icon name="chevronLeft" /></button>
      ) : null}
      {dl ? <DownloadSheet items={dl.items} title={dl.title} onClose={() => setDl(null)} /> : null}
      {menuItem ? <ItemMenu item={menuItem} startConfirm={menuConfirm} inResume={menuInResume} onClose={closeMenu} onChanged={onItemChanged} /> : null}
      {choice ? <ChoiceSheet choice={choice} onClose={closeChoice} /> : null}
      {saver ? <Screensaver /> : null}
      <div class={'toast' + (toastMsg ? ' show' : '')}>{toastMsg}</div>
    </Ctx.Provider>
  )
}

function renderRoute(r: Route, active: boolean) {
  switch (r.name) {
    case 'home': return <Home active={active} />
    case 'library': return <Library view={r.view} active={active} />
    case 'search': return <Search />
    case 'settings': return <SettingsScreen />
    case 'downloads': return <Downloads />
    case 'details': return <Details id={r.id} active={active} />
    case 'player': return <Player id={r.id} startMs={r.startMs} fromStart={r.fromStart} />
  }
}
