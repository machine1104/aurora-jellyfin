import { useEffect, useRef, useState } from 'preact/hooks'
import type { Item } from '../api/types'
import { Card } from '../components/Card'
import { TopBar } from '../components/TopBar'
import { isTouch } from '../nav/focus'
import { useApp } from '../store'
import { t } from '../i18n'

const KEYS = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('')

/** tvOS-style search: a one-line keyboard above live results. */
export function Search() {
  const { api } = useApp()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Item[] | null>(null)
  const [touch, setTouched] = useState(isTouch)
  useEffect(() => {
    const f = () => setTouched(isTouch())
    window.addEventListener('aurora-touch', f)
    return () => window.removeEventListener('aurora-touch', f)
  }, [])
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    clearTimeout(timer.current)
    if (q.trim().length < 2) { setResults(null); return }
    timer.current = window.setTimeout(() => {
      api.search(q.trim()).then(setResults).catch(() => setResults([]))
    }, 350)
  }, [q])

  return (
    <div class="page search">
      <div class="backdrop plain" />
      <div class="scroller" data-scroll="y" data-scroll-offset="16">
        <div data-row data-row-top>
          <TopBar />
          <div class="search-field">
            {touch
              ? <input data-nav class="search-input" type="search" value={q} placeholder={t('search.placeholder')} autocomplete="off"
                  onInput={(e) => setQ((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
              : <><span class={q ? '' : 'dim'}>{q || t('search.placeholder')}</span><span class="caret" /></>}
          </div>
          <div class="keyboard" data-nav-group style={touch ? { display: 'none' } : undefined}>
            <div class="kb-row">
              {KEYS.map((k) => (
                <button data-nav class="key" onClick={() => setQ(q + k)}>{k}</button>
              ))}
            </div>
            <div class="kb-row kb-actions">
              <button data-nav class="key wide" onClick={() => setQ(q + ' ')}>{t('search.space')}</button>
              <button data-nav class="key wide" onClick={() => setQ(q.slice(0, -1))}>{t('search.delete')}</button>
              <button data-nav class="key wide" onClick={() => setQ('')}>{t('search.clear')}</button>
            </div>
          </div>
        </div>
        {results && results.length === 0 ? <div class="empty">{t('search.noResults', { q })}</div> : null}
        {results && results.length ? (
          <div class="grid">
            {results.map((it) => (
              <div data-row class="grid-cell" key={it.Id}><Card item={it} variant="poster" /></div>
            ))}
          </div>
        ) : null}
        <div class="page-end" />
      </div>
    </div>
  )
}
