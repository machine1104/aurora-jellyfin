import { useEffect, useRef, useState } from 'preact/hooks'
import { backdropUrl, formatRuntime, logoUrl, plainText, TICKS_PER_MS, videoBadges } from '../api/jellyfin'
import type { Item } from '../api/types'
import { Icon } from '../components/Icon'
import { Backdrop, Shelf } from '../components/Shelf'
import { TopBar } from '../components/TopBar'
import { focusEl, isPointerFocus, isTouch, reveal } from '../nav/focus'
import { useApp } from '../store'
import { t } from '../i18n'

let launched = false
const SLIDE_MS = 8000

interface Row { title: string; items: Item[]; variant: 'landscape' | 'resume' | 'poster'; resume?: boolean }

/** Home: full-screen "featured" carousel (top shelf) and shelves below. */
export function Home({ active }: { active: boolean }) {
  const { api, views, push, refreshKey, openMenu } = useApp()
  const [featured, setFeatured] = useState<Item[]>([])
  const [slide, setSlide] = useState(0)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [inRows, setInRows] = useState(false)
  const [focusedItem, setFocusedItem] = useState<Item | null>(null)
  const focusTimer = useRef<number | undefined>(undefined)
  const settleFocus = (it: Item) => {
    clearTimeout(focusTimer.current)
    focusTimer.current = window.setTimeout(() => setFocusedItem(it), 350)
  }
  const root = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!views.length) return
    let cancelled = false
    const libs = views.filter((v) => ['movies', 'tvshows'].includes(v.CollectionType || ''))
    const latestOf = (v: Item) => api.items({
      parentId: v.Id, recursive: true, limit: 20,
      includeItemTypes: v.CollectionType === 'movies' ? 'Movie' : 'Series',
      sortBy: v.CollectionType === 'movies' ? 'DateCreated' : 'DateLastContentAdded', sortOrder: 'Descending',
    }).then((r) => r.Items).catch(() => [] as Item[])

    Promise.all([
      api.resume(20).catch(() => [] as Item[]),
      api.nextUp(20).catch(() => [] as Item[]),
      api.hiddenResume(),
      Promise.all(libs.map(latestOf)),
    ]).then(([resumeAll, nextAll, hidden, latest]) => {
      if (cancelled) return
      // One row like Apple TV's "Up Next": what you are watching, then the next episodes.
      const resume = resumeAll.filter((x) => !hidden(x))
      const next = nextAll.filter((x) => !hidden(x) && !resumeAll.some((y) => y.Id === x.Id))
      const r: Row[] = [
        { title: t('home.continue'), items: resume.concat(next), variant: 'resume' as const, resume: true },
        ...libs.map((v, i) => ({ title: v.CollectionType === 'movies' ? t('home.moviesAdded', { library: v.Name }) : t('home.newEpisodes', { library: v.Name }), items: latest[i], variant: 'landscape' as const })),
      ].filter((x) => x.items.length)
      if (r.length || !rows) setRows(r)
      // The artwork behind the rows can't stay that of a title that is gone (deleted).
      setFocusedItem((f) => (f && r.some((x) => x.items.some((i) => i.Id === f.Id)) ? f : null))
      // Featured: the newest titles that have both artwork and a title logo.
      const pool = latest.reduce((a, b) => a.concat(b), [] as Item[])
        .filter((x) => x.BackdropImageTags?.length && x.ImageTags?.Logo && !x.UserData?.Played)
      const mixed: Item[] = []
      for (let i = 0; mixed.length < 6 && i < 20; i++) libs.forEach((_, li) => {
        const cand = latest[li].filter((x) => pool.includes(x))[i]
        if (cand && mixed.length < 6) mixed.push(cand)
      })
      // A failed or empty reload (e.g. the network still waking up after playback) keeps the titles already shown.
      const nextFeatured = mixed.length ? mixed : pool.slice(0, 6)
      if (nextFeatured.length) setFeatured(nextFeatured)
    })
    return () => { cancelled = true }
  }, [views, refreshKey])

  // Auto-advance the carousel while the focus is on it.
  useEffect(() => {
    clearTimeout(timer.current)
    if (!active || inRows || featured.length < 2) return
    timer.current = window.setTimeout(() => setSlide((s) => (s + 1) % featured.length), SLIDE_MS)
    return () => clearTimeout(timer.current)
  }, [slide, inRows, active, featured.length])

  // First launch: focus the main button of the carousel.
  useEffect(() => {
    if (!featured.length || launched || !active) return
    launched = true
    requestAnimationFrame(() => focusEl(root.current?.querySelector('.hero [data-nav]') as HTMLElement, { instant: true }))
  }, [featured.length])

  function onFocusIn(e: FocusEvent) {
    if (isPointerFocus() || isTouch()) return   // pointing doesn't switch the page between hero and shelves
    const t = e.target as HTMLElement
    if (t.closest('.sidebar-layer')) return   // the sidebar opens over the page as it is
    setInRows(!!t.closest('.shelf'))
    // The tab bar floats outside the scroller: going back to it scrolls the page to the top.
    if (t.closest('.topbar-float')) {
      const hero = root.current?.querySelector('.hero') as HTMLElement | null
      if (hero) reveal(hero)
    }
  }

  // ←/→ past the hero buttons switches title, like the Apple TV top shelf.
  function onEdge(e: Event) {
    const t = e.target as HTMLElement
    if (!t.closest('.hero') || featured.length < 2) return
    const dir = (e as CustomEvent).detail.dir
    if (dir === 'left' || dir === 'right') e.preventDefault()   // the carousel uses it: no sidebar from here
    if (dir === 'right') setSlide((s) => (s + 1) % featured.length)
    if (dir === 'left') setSlide((s) => (s - 1 + featured.length) % featured.length)
  }

  // Finger: swiping the carousel changes title; scrolling the page decides whether we are in the rows.
  const swipe = useRef<{ x: number; y: number } | null>(null)
  function onSwipeEnd(e: TouchEvent) {
    const s = swipe.current, p = e.changedTouches[0]
    swipe.current = null
    if (!s || featured.length < 2 || Math.abs(p.clientX - s.x) < 60 || Math.abs(p.clientX - s.x) < Math.abs(p.clientY - s.y) * 1.5) return
    const step = p.clientX < s.x ? 1 : -1
    setSlide((n) => (n + step + featured.length) % featured.length)
  }
  function onScroll(e: Event) {
    const s = e.currentTarget as HTMLElement
    if (isTouch()) setInRows(s.scrollTop > s.clientHeight * 0.3)
  }

  function openResume(it: Item) {
    push({ name: 'player', id: it.Id, startMs: (it.UserData?.PlaybackPositionTicks || 0) / TICKS_PER_MS })
  }

  const hero = featured[slide % Math.max(1, featured.length)]
  const bgItem = inRows && focusedItem ? focusedItem : hero
  const heroLogo = hero ? logoUrl(api, hero, 900) : undefined
  const pos = hero?.UserData?.PlaybackPositionTicks || 0

  return (
    <div class={'page home' + (inRows ? ' in-rows' : '')} ref={root}
      onFocusCapture={onFocusIn} {...{ ontvedge: onEdge }}>
      {active ? <Backdrop src={bgItem ? backdropUrl(api, bgItem) : undefined} dim={inRows ? 0.72 : 0} kenburns /> : null}
      {/* While the home is loading the menu button isn't picked by itself: the first selection goes to the carousel. */}
      <div class="topbar-float" {...(!featured.length && !rows ? { 'data-no-autofocus': '' } : {})}><TopBar /></div>
      <div class="scroller" data-scroll="y" data-scroll-offset="6" onScroll={onScroll}>
        <section class="hero" data-row data-row-top
          onTouchStart={(e) => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }} onTouchEnd={onSwipeEnd}>
          {hero ? (
            <div class="hero-info" key={hero.Id}>
              {heroLogo ? <img class="hero-logo" src={heroLogo} alt={hero.Name} /> : <h1 class="hero-title">{hero.Name}</h1>}
              <div class="meta">
                {hero.ProductionYear ? <span>{hero.ProductionYear}</span> : null}
                {hero.RunTimeTicks && hero.Type === 'Movie' ? <span>{formatRuntime(hero.RunTimeTicks)}</span> : null}
                {hero.Genres?.slice(0, 2).map((g) => <span>{g}</span>)}
                {hero.OfficialRating ? <span class="rating">{hero.OfficialRating}</span> : null}
                {videoBadges(hero).filter((b) => b !== 'CC').map((b) => <span class="badge">{b}</span>)}
              </div>
              {hero.Overview ? <p class="hero-overview">{plainText(hero.Overview)}</p> : null}
              <div class="actions" data-nav-group>
                {hero.Type === 'Movie' ? (
                  <button data-nav class="pill-btn primary" {...{ ontvlongpress: (e: Event) => { e.preventDefault(); openMenu(hero) } }} onClick={() => push({ name: 'player', id: hero.Id, startMs: pos / TICKS_PER_MS })}>
                    <Icon name="play" /> {pos > 0 ? t('action.resume') : t('action.play')}
                  </button>
                ) : (
                  <button data-nav class="pill-btn primary" {...{ ontvlongpress: (e: Event) => { e.preventDefault(); openMenu(hero) } }} onClick={() => push({ name: 'details', id: hero.Id })}>
                    <Icon name="play" /> {t('home.episodes')}
                  </button>
                )}
                <button data-nav class="round-btn" onClick={() => push({ name: 'details', id: hero.Id })} aria-label={t('action.details')}>
                  <Icon name="info" /><span class="round-label">{t('action.details')}</span>
                </button>
                <button data-nav class="round-btn" onClick={() => openMenu(hero)} aria-label={t('action.more')}>
                  <Icon name="more" /><span class="round-label">{t('action.more')}</span>
                </button>
              </div>
            </div>
          ) : null}
          {featured.length > 1 ? (
            <div class="dots">
              {featured.map((_, i) => <span key={i + '-' + (i === slide ? slide : 'x')} class={'dot' + (i === slide ? ' on' : '')} />)}
            </div>
          ) : null}
          {rows && rows.length ? (
            <button class="scroll-hint" aria-label={rows[0].title} onClick={() => {
              const first = root.current?.querySelector('.shelf [data-nav]') as HTMLElement
              focusEl(first)
              if (isTouch() && first) reveal(first, false, 'xy', true)
            }}>
              <Icon name="chevronDown" />
            </button>
          ) : null}
        </section>
        {rows === null ? <div class="loading">{t('app.loading')}</div> : null}
        {rows && rows.length === 0 ? <div class="empty">{t('home.empty')}</div> : null}
        {rows?.map((r) => (
          <Shelf key={r.title} title={r.title} items={r.items} variant={r.variant} onFocus={settleFocus}
            onClick={r.variant === 'resume' ? openResume : undefined} inResumeRow={!!r.resume} />
        ))}
        <div class="page-end" />
      </div>
    </div>
  )
}
