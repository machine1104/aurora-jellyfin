import { useEffect, useRef, useState } from 'preact/hooks'
import { backdropUrl } from '../api/jellyfin'
import type { Item } from '../api/types'
import { Card } from '../components/Card'
import { isTouch } from '../nav/focus'
import { Backdrop } from '../components/Shelf'
import { TopBar } from '../components/TopBar'
import { useApp } from '../store'
import { t, type TextKey } from '../i18n'

const SORTS: { label: TextKey; by: string; order: string }[] = [
  { label: 'library.sortAdded', by: 'DateCreated,SortName', order: 'Descending' },
  { label: 'library.sortTitle', by: 'SortName', order: 'Ascending' },
  { label: 'library.sortYear', by: 'ProductionYear,PremiereDate,SortName', order: 'Descending' },
  { label: 'library.sortRating', by: 'CommunityRating,SortName', order: 'Descending' },
]
const PAGE = 120

function includeTypes(view: Item) {
  switch (view.CollectionType) {
    case 'movies': return 'Movie'
    case 'tvshows': return 'Series'
    case 'boxsets': return 'BoxSet'
    default: return undefined
  }
}

export function Library({ view, active }: { view: Item; active: boolean }) {
  const { api, refreshKey } = useApp()
  const [items, setItems] = useState<Item[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [sort, setSort] = useState(0)
  const [unwatched, setUnwatched] = useState(false)
  const [focused, setFocused] = useState<Item | null>(null)
  const loading = useRef(false)
  const gen = useRef(0)

  function load(start: number) {
    if (loading.current && start > 0) return
    loading.current = true
    const g = gen.current
    const s = SORTS[sort]
    api.items({
      parentId: view.Id, recursive: true, includeItemTypes: includeTypes(view),
      sortBy: s.by, sortOrder: s.order, startIndex: start, limit: PAGE,
      filters: unwatched ? 'IsUnplayed' : undefined,
    }).then((r) => {
      if (g !== gen.current) return
      setTotal(r.TotalRecordCount)
      setItems((prev) => (start === 0 ? r.Items : prev.concat(r.Items)))
    }).finally(() => { loading.current = false })
  }

  useEffect(() => { gen.current++; loading.current = false; load(0) }, [view.Id, sort, unwatched, refreshKey])

  const focusTimer = useRef<number | undefined>(undefined)
  function onFocusCard(it: Item, index: number) {
    clearTimeout(focusTimer.current)
    focusTimer.current = window.setTimeout(() => setFocused(it), 350)
    if (total !== null && items.length < total && index > items.length - 18) load(items.length)
  }

  // With a finger nothing is focused while scrolling: load more when the end gets close.
  function onScroll(e: Event) {
    const s = e.currentTarget as HTMLElement
    if (isTouch() && total !== null && items.length < total && s.scrollTop + s.clientHeight * 2.5 > s.scrollHeight) load(items.length)
  }

  return (
    <div class="page library">
      {active ? <Backdrop src={focused ? backdropUrl(api, focused) : undefined} dim={0.7} /> : null}
      <div class="scroller" data-scroll="y" data-scroll-offset="16" onScroll={onScroll}>
        <div data-row data-row-top>
          <TopBar />
          <div class="lib-head">
            <h1 class="lib-title">{view.Name}</h1>
            <div class="lib-filters" data-nav-group>
              <button data-nav class="chip" onClick={() => setSort((sort + 1) % SORTS.length)}>
                {t('library.sort', { by: t(SORTS[sort].label) })}
              </button>
              <button data-nav class={'chip' + (unwatched ? ' on' : '')} onClick={() => setUnwatched(!unwatched)}>
                {unwatched ? '✓ ' : ''}{t('library.unwatched')}
              </button>
              {total !== null ? <span class="dim count">{t('library.count', { n: total })}</span> : null}
            </div>
          </div>
        </div>
        <div class="grid">
          {items.map((it, i) => (
            <div data-row class="grid-cell" key={it.Id}>
              <Card item={it} variant="poster" onFocus={(x) => onFocusCard(x, i)} />
            </div>
          ))}
        </div>
        {total === 0 ? <div class="empty">{t('library.empty')}</div> : null}
        <div class="page-end" />
      </div>
    </div>
  )
}
