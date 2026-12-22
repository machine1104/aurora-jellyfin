import { useEffect, useRef, useState } from 'preact/hooks'
import { focusEl, focusFirst } from '../nav/focus'
import { isBackKey } from '../platform'
import { canDownload } from '../offline'
import { useApp, type Route } from '../store'
import { Icon } from './Icon'
import { t } from '../i18n'

function sameRoute(a: Route, b: Route) {
  if (a.name !== b.name) return false
  if (a.name === 'library' && b.name === 'library') return a.view.Id === b.view.Id
  return true
}

/**
 * Page header: a menu button that opens a Plex-style sidebar (home, libraries, search, profile).
 * It is part of the page's first row, so it scrolls away with it.
 */
export function TopBar() {
  const { views, replaceBase, baseRoute, session, offline } = useApp()
  const [open, setOpen] = useState(false)
  const burger = useRef<HTMLButtonElement>(null)
  const side = useRef<HTMLDivElement>(null)

  const entries: { label: string; route: Route; icon: string }[] = [
    ...(offline ? [] : [{ label: t('nav.home'), route: { name: 'home' } as Route, icon: 'home' }]),
    ...views
      .filter((v) => !v.CollectionType || ['movies', 'tvshows', 'boxsets', 'homevideos', 'mixed'].includes(v.CollectionType))
      .map((v) => ({ label: v.Name, route: { name: 'library', view: v } as Route, icon: v.CollectionType === 'tvshows' ? 'tv' : 'film' })),
    ...(offline ? [] : [{ label: t('nav.search'), route: { name: 'search' } as Route, icon: 'search' }]),
    ...(canDownload ? [{ label: t('nav.downloads'), route: { name: 'downloads' } as Route, icon: 'download' }] : []),
    { label: t('nav.settings'), route: { name: 'settings' }, icon: 'user' },
  ]

  /** Where focus was when the sidebar opened: closing it goes back there. */
  const opener = useRef<HTMLElement | null>(null)
  function openSidebar() {
    opener.current = document.activeElement as HTMLElement | null
    setOpen(true)
  }
  function close(refocus = true) {
    setOpen(false)
    const back = opener.current && opener.current.isConnected ? opener.current : burger.current
    if (refocus) requestAnimationFrame(() => focusEl(back, { instant: true }))
  }

  // ◀ with nothing more on the left (first card of a row, first column…) opens the sidebar, like the burger.
  useEffect(() => {
    const onEdge = (e: Event) => {
      const el = e.target as HTMLElement
      const page = burger.current && burger.current.closest('.page')
      if (open || e.defaultPrevented || (e as CustomEvent).detail.dir !== 'left' || !page || !page.contains(el)) return
      if (el.closest('[data-nav-layer]')) return   // menus, player…
      openSidebar()
    }
    document.addEventListener('tvedge', onEdge)
    return () => document.removeEventListener('tvedge', onEdge)
  }, [open])

  useEffect(() => {
    if (!open) return
    requestAnimationFrame(() => side.current && focusFirst(side.current))
    const onKey = (e: KeyboardEvent) => {
      // Back, or ▶ (the way it came in from the left), closes it and returns to where focus was.
      if (isBackKey(e) || e.key === 'Backspace' || e.key === 'ArrowRight' || e.keyCode === 39) { e.preventDefault(); e.stopImmediatePropagation(); close() }
    }
    const onClose = () => close()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('aurora-close-sidebar', onClose)
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('aurora-close-sidebar', onClose) }
  }, [open])

  return (
    <>
      <nav class="topbar" data-nav-group>
        <button data-nav data-autofocus ref={burger} class="burger" onClick={openSidebar} aria-label={t('nav.menu')}>
          <Icon name="menu" />
        </button>
      </nav>
      {open ? (
        <div class="sidebar-layer" data-nav-layer ref={side}>
          <div class="sidebar-scrim" onClick={() => close()} />
          <aside class="sidebar">
            <div class="sidebar-user">
              <span class="avatar-dot">{session.userName.slice(0, 1).toUpperCase()}</span>
              <span class="sidebar-name">{session.userName}</span>
            </div>
            <div class="sidebar-list" data-nav-group>
              {entries.map((t) => {
                const selected = sameRoute(t.route, baseRoute)
                return (
                  <button data-nav {...(selected ? { 'data-autofocus': '' } : {})}
                    class={'side-item' + (selected ? ' selected' : '')}
                    onClick={() => { setOpen(false); if (!selected) replaceBase(t.route); else requestAnimationFrame(() => focusEl(burger.current, { instant: true })) }}>
                    <Icon name={t.icon} /> <span>{t.label}</span>
                  </button>
                )
              })}
            </div>
          </aside>
        </div>
      ) : null}
    </>
  )
}
