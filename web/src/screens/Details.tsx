import { useEffect, useRef, useState } from 'preact/hooks'
import {
  backdropUrl, endsAtLabel, episodeLabel, formatRuntime, logoUrl, plainText, remainingLabel, TICKS_PER_MS, videoBadges,
} from '../api/jellyfin'
import type { Item, PersonInfo } from '../api/types'
import { Card } from '../components/Card'
import { Icon } from '../components/Icon'
import { Backdrop, Shelf } from '../components/Shelf'
import { focusEl, focusFirst, isTouch } from '../nav/focus'
import { canDownload, useDownloads, type Download } from '../offline'
import { useApp } from '../store'
import { languageName, locale, t } from '../i18n'

export function Details({ id, active }: { id: string; active: boolean }) {
  const { api, push, toast, refreshKey, openMenu, openDownload, session } = useApp()
  const stored = useDownloads(session)
  const [item, setItem] = useState<Item | null>(null)
  const [series, setSeries] = useState<Item | null>(null)
  const [seasons, setSeasons] = useState<Item[]>([])
  const [season, setSeason] = useState<string | null>(null)
  const [episodes, setEpisodes] = useState<Item[]>([])
  const [nextUp, setNextUp] = useState<Item | null>(null)
  const [resumeEp, setResumeEp] = useState<Item | null>(null)
  const [similar, setSimilar] = useState<Item[]>([])
  const [children, setChildren] = useState<Item[]>([])
  const [error, setError] = useState(false)
  const [dimmed, setDimmed] = useState(false)
  const [, setMinute] = useState(0)
  // For series the Play button arrives a moment after the others: move the first focus to it.
  const opened = useRef(Date.now())
  const playSeen = useRef(false)
  const onPlayButton = (el: HTMLButtonElement | null) => {
    if (!el || playSeen.current) return
    playSeen.current = true
    const a = document.activeElement
    if (Date.now() - opened.current < 3000 && a && a.matches('.details .round-btn') && el.closest('.details')!.contains(a)) focusEl(el, { instant: true })
  }

  // Keep "Finisce alle…" right while the page stays open.
  useEffect(() => {
    if (!active) return
    const t = window.setInterval(() => setMinute((m) => m + 1), 20000)
    return () => clearInterval(t)
  }, [active])

  // Load the item, and for episodes/seasons the parent series too.
  useEffect(() => {
    let off = false
    api.item(id).then(async (it) => {
      if (off) return
      setItem(it)
      const seriesId = it.Type === 'Series' ? it.Id : it.SeriesId
      if (seriesId) {
        const [s, ss, nu] = await Promise.all([
          it.Type === 'Series' ? Promise.resolve(it) : api.item(seriesId),
          api.seasons(seriesId),
          api.nextUp(1, seriesId).catch(() => []),
        ])
        if (off) return
        setSeries(s)
        setSeasons(ss)
        setNextUp(it.Type === 'Series' ? nu[0] || null : null)
        // Next Up skips half-watched episodes, so look for one to resume separately.
        if (it.Type === 'Series' || it.Type === 'Season') {
          api.items({ parentId: it.Id, recursive: true, includeItemTypes: 'Episode', filters: 'IsResumable', sortBy: 'DatePlayed', sortOrder: 'Descending', limit: 1 })
            .then((r) => !off && setResumeEp(r.Items[0] || null)).catch(() => undefined)
        } else setResumeEp(null)
        setSeason((prev) => prev || (it.Type === 'Season' ? it.Id : it.SeasonId) || (nu[0]?.SeasonId) || ss[0]?.Id || null)
      }
      if (it.Type === 'BoxSet') api.items({ parentId: it.Id, sortBy: 'ProductionYear,SortName' }).then((r) => !off && setChildren(r.Items))
      if (it.Type === 'Movie' || it.Type === 'Series') api.similar(it.Id).then((r) => !off && setSimilar(r)).catch(() => undefined)
    }).catch(() => !off && setError(true))
    return () => { off = true }
  }, [id, refreshKey])

  useEffect(() => {
    if (!season || !series) return
    let off = false
    api.episodes(series.Id, season).then((e) => !off && setEpisodes(e))
    return () => { off = true }
  }, [season, series?.Id, refreshKey])

  // Focus the main button once the page has content.
  useEffect(() => {
    if (item && active) requestAnimationFrame(() => {
      const a = document.activeElement
      if (!a || a === document.body || !a.closest('.details')) focusFirst(document.querySelector('.details') as HTMLElement)
    })
  }, [item?.Id])

  if (error) return <div class="page details"><div class="empty">{t('details.loadFailed')}</div></div>
  if (!item) return <div class="page details"><div class="loading">{t('app.loading')}</div></div>

  const art = item.Type === 'Episode' || item.Type === 'Season' ? (series || item) : item
  const logo = logoUrl(api, art)
  const pos = item.UserData?.PlaybackPositionTicks || 0

  // What the big Play button does.
  let playTarget: Item | null = null
  let playLabel = t('action.play')
  let playStart = 0
  if (item.Type === 'Movie' || item.Type === 'Episode' || item.Type === 'Video') {
    playTarget = item
    if (pos > 0) { playLabel = t('action.resume'); playStart = pos / TICKS_PER_MS }
  } else if ((item.Type === 'Series' || item.Type === 'Season') && (nextUp || episodes[0])) {
    playTarget = resumeEp || nextUp || episodes[0]
    const p = playTarget.UserData?.PlaybackPositionTicks || 0
    playStart = p / TICKS_PER_MS
    playLabel = `${p > 0 ? t('action.resume') : t('action.play')} ${episodeLabel(playTarget)}`
  }

  const fav = !!item.UserData?.IsFavorite
  const played = !!item.UserData?.Played
  const badges = videoBadges(item)
  const single = item.Type === 'Movie' || item.Type === 'Episode' || item.Type === 'Video'
  const mine = single ? stored.find((d) => d.id === item.Id) : undefined
  const people = (art.People || item.People || []).filter((p) => p.Type === 'Actor' || p.Type === 'Director').slice(0, 20)

  async function toggleFav() {
    await api.setFavorite(item!.Id, !fav).catch(() => toast(t('app.opFailed')))
    setItem({ ...item!, UserData: { ...item!.UserData, IsFavorite: !fav } })
  }
  async function togglePlayed() {
    await api.setPlayed(item!.Id, !played).catch(() => toast(t('app.opFailed')))
    setItem({ ...item!, UserData: { ...item!.UserData, Played: !played, PlaybackPositionTicks: 0 } })
    toast(played ? t('action.markedUnwatched') : t('action.markedWatched'))
  }

  return (
    <div class="page details" onFocusCapture={(e) => !isTouch() && setDimmed(!(e.target as HTMLElement).closest('.details-hero'))}>
      {active ? <Backdrop src={backdropUrl(api, item) || backdropUrl(api, art)} dim={dimmed ? 0.72 : 0} kenburns /> : null}
      <div class="scroller" data-scroll="y" data-scroll-offset="10"
        onScroll={(e) => { const s = e.currentTarget as HTMLElement; if (isTouch()) setDimmed(s.scrollTop > s.clientHeight * 0.3) }}>
        <section class="details-hero" data-row data-row-top>
          <div class="details-info">
            {logo ? <img class="hero-logo" src={logo} alt={art.Name} /> : <h1 class="hero-title">{art.Name}</h1>}
            {item.Type === 'Episode' ? <h2 class="ep-title">{episodeLabel(item)} · {item.Name}</h2> : null}
            <div class="meta">
              {item.ProductionYear ? <span>{item.ProductionYear}</span> : null}
              {item.Type === 'Series' && seasons.length ? <span>{t(seasons.length === 1 ? 'details.season' : 'details.seasons', { n: seasons.length })}</span> : null}
              {item.RunTimeTicks && item.Type !== 'Series' ? <span>{formatRuntime(item.RunTimeTicks)}</span> : null}
              {item.Type === 'Movie' || item.Type === 'Episode' || item.Type === 'Video' ? (endsAtLabel(item) ? <span class="ends-at">{endsAtLabel(item)}</span> : null) : null}
              {(art.Genres || []).slice(0, 3).map((g) => <span>{g}</span>)}
              {item.OfficialRating ? <span class="rating">{item.OfficialRating}</span> : null}
              {item.CommunityRating ? <span>★ {item.CommunityRating.toFixed(1)}</span> : null}
              {badges.map((b) => <span class="badge">{b}</span>)}
            </div>
            {item.Overview || art.Overview ? <p class="details-overview">{plainText(item.Overview || art.Overview)}</p> : null}

            <div class="actions" data-nav-group>
              {playTarget ? (
                <button ref={onPlayButton} data-nav data-autofocus class="pill-btn primary" {...{ ontvlongpress: (e: Event) => { e.preventDefault(); openMenu(item) } }}
                  onClick={() => push({ name: 'player', id: playTarget!.Id, startMs: playStart })}>
                  <Icon name="play" /> {playLabel}
                </button>
              ) : null}
              {playTarget && playStart > 0 ? (
                <button data-nav class="pill-btn" onClick={() => push({ name: 'player', id: playTarget!.Id, startMs: 0, fromStart: true })}>
                  <Icon name="restart" /> {t('action.fromStart')}
                </button>
              ) : null}
              {item.Type === 'Episode' && item.SeriesId ? (
                <button data-nav class="pill-btn" onClick={() => push({ name: 'details', id: item.SeriesId! })}>{t('action.goToSeries')}</button>
              ) : null}
              <button data-nav class={'round-btn' + (played ? ' on' : '')} onClick={togglePlayed} aria-label={t('details.watched')}>
                <Icon name="check" />
                <span class="round-label">{played ? t('details.watchedUndo') : t('action.markWatched')}</span>
              </button>
              <button data-nav class={'round-btn' + (fav ? ' on' : '')} onClick={toggleFav} aria-label={t('details.favorite')}>
                <Icon name={fav ? 'heart' : 'heartOutline'} />
                <span class="round-label">{fav ? t('details.inFavorites') : t('action.addFavorite')}</span>
              </button>
              {canDownload && (single ? item.CanDownload !== false : episodes.length > 0) ? (
                <button data-nav class={'round-btn' + (mine ? ' on' : '')} aria-label={t('dl.download')}
                  onClick={() => (mine ? push({ name: 'downloads' }) : single ? openDownload([item], item.Name)
                    : openDownload(episodes, `${art.Name} · ${seasons.find((s) => s.Id === season)?.Name || ''}`))}>
                  {mine && mine.state === 'downloading' ? <span class="dl-pct">{Math.floor(mine.percent)}%</span> : <Icon name={mine && mine.state === 'done' ? 'check' : 'download'} />}
                  <span class="round-label">{single ? t('dl.download') : t('dl.season')}</span>
                </button>
              ) : null}
              {item.CanDelete ? (
                <button data-nav class="round-btn" onClick={() => openMenu(item, { confirmDelete: true })} aria-label={t('action.delete')}>
                  <Icon name="trash" />
                  <span class="round-label">{t('action.delete')}</span>
                </button>
              ) : null}
              <button data-nav class="round-btn" onClick={() => openMenu(item)} aria-label={t('action.more')}>
                <Icon name="more" />
                <span class="round-label">{t('action.more')}</span>
              </button>
            </div>
            {playTarget && remainingLabel(playTarget) ? <div class="dim small remaining">{remainingLabel(playTarget)}</div> : null}
          </div>
        </section>

        {seasons.length > 0 && (item.Type === 'Series' || item.Type === 'Season' || item.Type === 'Episode') ? (
          <section class="shelf" data-row>
            <div class="season-tabs" data-scroll="x" data-nav-group>
              {/* A single season is only a title: ▼ goes straight from the buttons to the episodes. */}
              {seasons.length === 1 ? <span class="season-tab on single">{seasons[0].Name}</span> : seasons.map((s) => (
                <button data-nav class={'season-tab' + (s.Id === season ? ' on' : '')} onClick={() => setSeason(s.Id)}
                  onFocus={() => setSeason(s.Id)}>{s.Name}</button>
              ))}
            </div>
            <div class="shelf-track" data-scroll="x" data-nav-group>
              {episodes.map((e) => (
                <div class="episode-wrap" key={e.Id}>
                  <Card item={e} variant="episode"
                    onClick={(x) => push({ name: 'player', id: x.Id, startMs: (x.UserData?.PlaybackPositionTicks || 0) / TICKS_PER_MS })} />
                  {canDownload && e.CanDownload !== false ? <EpisodeDownload e={e} d={stored.find((x) => x.id === e.Id)} /> : null}
                  <p class="episode-overview">{plainText(e.Overview)}</p>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {children.length ? <Shelf title={t('details.inCollection')} items={children} variant="poster" /> : null}
        {people.length ? <CastRow people={people} /> : null}
        <Shelf title={t('details.similar')} items={similar} variant="landscape" />
        <InfoSection item={item} art={art} />
        <div class="page-end" />
      </div>
    </div>
  )
}

/** Tablets: download one episode, or see how it is going. */
function EpisodeDownload({ e, d }: { e: Item; d?: Download }) {
  const { push, openDownload } = useApp()
  return (
    <button data-nav class={'ep-dl' + (d && d.state === 'done' ? ' done' : '')}
      onClick={() => (d ? push({ name: 'downloads' }) : openDownload([e], `${episodeLabel(e)} · ${e.Name}`))}>
      <Icon name={d && d.state === 'done' ? 'check' : 'download'} />
      {!d ? t('dl.download') : d.state === 'done' ? t('dl.done') : d.state === 'downloading' ? Math.floor(d.percent) + '%' : d.state === 'failed' ? t('dl.failed') : t('dl.queued')}
    </button>
  )
}

function CastRow({ people }: { people: PersonInfo[] }) {
  const { api } = useApp()
  return (
    <section class="shelf" data-row>
      <h2 class="shelf-title">{t('details.cast')}</h2>
      <div class="shelf-track" data-scroll="x" data-nav-group>
        {people.map((p) => {
          const img = api.personImage(p.Id, p.PrimaryImageTag)
          return (
            <div class="person">
              <button data-nav class="person-photo" aria-label={p.Name}>
                {img ? <img src={img} loading="lazy" alt="" /> : <span>{p.Name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>}
              </button>
              <div class="person-name">{p.Name}</div>
              <div class="person-role">{p.Type === 'Director' ? t('details.director') : p.Role}</div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Apple TV-style "Informazioni" grid: what you would look up before pressing play. */
function InfoSection({ item, art }: { item: Item; art: Item }) {
  const src = item.MediaSources?.[0]
  const streams = src?.MediaStreams || item.MediaStreams || []
  const video = streams.find((s) => s.Type === 'Video')
  const audio = streams.filter((s) => s.Type === 'Audio').slice(0, 4)
  const subs = streams.filter((s) => s.Type === 'Subtitle')
  const people = art.People || item.People || []
  const cells: [string, string][] = [
    [t('details.genre'), (art.Genres || []).join(', ')],
    [t('details.director'), people.filter((p) => p.Type === 'Director').map((p) => p.Name).slice(0, 3).join(', ')],
    [t('details.writers'), people.filter((p) => p.Type === 'Writer').map((p) => p.Name).slice(0, 3).join(', ')],
    [t('details.studio'), (art.Studios || []).map((s) => s.Name).slice(0, 3).join(', ')],
    [t('details.released'), item.PremiereDate ? new Date(item.PremiereDate).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : ''],
    [t('details.runtime'), item.RunTimeTicks ? formatRuntime(item.RunTimeTicks) : ''],
    [t('details.video'), video ? (video.DisplayTitle || video.Codec || '') : ''],
    [t('details.audio'), audio.map((a) => (a.DisplayTitle || a.Language || '').split(' - ').slice(0, 2).join(' · ')).join('\n')],
    [t('details.subtitles'), Array.from(new Set(subs.map((s) => s.Language ? languageName(s.Language) : (s.DisplayTitle || '')))).filter(Boolean).join(', ')],
  ].filter((c) => c[1]) as [string, string][]
  if (!cells.length) return null
  return (
    <section class="shelf info-section" data-row>
      <h2 class="shelf-title">{t('details.info')}</h2>
      <button data-nav class="info-grid" aria-label={t('details.info')}>
        {cells.map(([k, v]) => <div class="info-cell"><b>{k}</b><p>{v}</p></div>)}
      </button>
    </section>
  )
}
