import { useEffect, useRef, useState } from 'preact/hooks'
import { episodeLabel, TICKS_PER_MS } from '../api/jellyfin'
import { Icon } from '../components/Icon'
import { TopBar } from '../components/TopBar'
import { t } from '../i18n'
import { formatBytes, freeSpace, localImage, localItem, pause, qualityLabel, refreshStored, remove, resume, useDownloads, type Download } from '../offline'
import { useApp } from '../store'

/** Titles on this device: films, then series with their episodes. */
export function Downloads() {
  const { api, session, offline, retryServer } = useApp()
  const all = useDownloads(session)
  useEffect(() => { if (!offline) refreshStored(api).catch(() => undefined) }, [offline])

  const groups: { title: string; items: Download[] }[] = []
  const films = all.filter((d) => d.item.Type !== 'Episode')
  if (films.length) groups.push({ title: t('dl.films'), items: films })
  for (const d of all) {
    if (d.item.Type !== 'Episode') continue
    const name = d.item.SeriesName || ''
    let g = groups.find((x) => x.title === name)
    if (!g) groups.push(g = { title: name, items: [] })
    g.items.push(d)
  }
  const order = (d: Download) => (d.item.ParentIndexNumber || 0) * 10000 + (d.item.IndexNumber || 0)
  groups.forEach((g) => g.items.sort((a, b) => order(a) - order(b)))
  const used = all.reduce((n, d) => n + d.bytes, 0)

  return (
    <div class="page downloads">
      <div class="backdrop plain" />
      <div class="scroller" data-scroll="y" data-scroll-offset="16">
        <div data-row data-row-top>
          <TopBar />
          <div class="lib-head"><h1 class="lib-title">{t('nav.downloads')}</h1></div>
          {offline ? (
            <div class="dl-offline"><span>{t('dl.offline')}</span><button data-nav class="chip" onClick={retryServer}>{t('dl.retry')}</button></div>
          ) : null}
          <p class="dim small dl-note">{all.length ? t('dl.used', { size: formatBytes(used) }) + ' · ' : ''}{t('dl.free', { size: formatBytes(freeSpace()) })}</p>
        </div>
        {!all.length ? <div class="empty">{t('dl.empty')}</div> : null}
        {groups.map((g) => (
          <section class="dl-group" key={g.title}>
            <h2>{g.title}</h2>
            {g.items.map((d) => <Row key={d.key} d={d} />)}
          </section>
        ))}
        <div class="page-end" />
      </div>
    </div>
  )
}

function Row({ d }: { d: Download }) {
  const { push, toast } = useApp()
  const [sure, setSure] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const it = localItem(d)
  const img = localImage(d, 'landscape.jpg') || localImage(d, 'poster.jpg')
  const pos = it.UserData?.PlaybackPositionTicks || 0
  const size = d.bytes ? formatBytes(d.bytes) : ''
  const state = d.state === 'done' ? [qualityLabel(d.quality), size, it.UserData?.Played ? t('details.watched') : '']
    : d.state === 'failed' ? [t('dl.failed')]
    : [d.state === 'queued' ? t('dl.queued') : d.state === 'waiting' ? t('dl.waiting') : d.state === 'paused' ? t('dl.paused') : Math.floor(d.percent) + '%',
      d.quality === 'original' && d.estBytes && !d.hls ? `${formatBytes(d.bytes)} / ${formatBytes(d.estBytes)}` : size, qualityLabel(d.quality)]

  function onRemove() {
    if (sure) { remove(d); return }
    setSure(true)
    timer.current = window.setTimeout(() => setSure(false), 3000)
  }

  return (
    <div class="dl-row" data-row data-nav-group>
      <button data-nav class="dl-main" onClick={() => (d.state === 'done' ? push({ name: 'player', id: d.id, startMs: pos / TICKS_PER_MS }) : toast(t('dl.notReady')))}>
        <div class="dl-thumb">
          {img ? <img src={img} alt="" /> : null}
          {d.state === 'done' && it.UserData?.PlayedPercentage ? <span class="progress"><span style={{ width: it.UserData.PlayedPercentage + '%' }} /></span> : null}
        </div>
        <div class="dl-text">
          <div class="dl-name">{it.Type === 'Episode' ? `${episodeLabel(it)} · ` : ''}{it.Name}</div>
          <div class={'dl-sub' + (d.state === 'failed' ? ' bad' : '')}>{state.filter(Boolean).join(' · ')}</div>
          {d.state !== 'done' ? <div class="dl-bar"><span style={{ width: d.percent + '%' }} /></div> : null}
        </div>
      </button>
      {d.state === 'done' ? null : d.state === 'paused' || d.state === 'failed'
        ? <button data-nav class="dl-btn" onClick={() => resume(d)} aria-label={t('action.resume')}><Icon name={d.state === 'failed' ? 'restart' : 'download'} /></button>
        : <button data-nav class="dl-btn" onClick={() => pause(d)} aria-label={t('dl.pause')}><Icon name="pause" /></button>}
      <button data-nav class={'dl-btn' + (sure ? ' sure' : '')} onClick={onRemove} aria-label={t('action.delete')}>
        {sure ? t('dl.sure') : <Icon name="trash" />}
      </button>
    </div>
  )
}
