import { useState } from 'preact/hooks'
import { backdropUrl, episodeLabel, landscapeUrl, logoUrl, posterUrl, remainingLabel, remainingTime } from '../api/jellyfin'
import type { Item } from '../api/types'
import { useApp } from '../store'
import { t } from '../i18n'

export type CardVariant = 'poster' | 'landscape' | 'episode' | 'resume'

interface Props {
  item: Item
  variant: CardVariant
  onFocus?: (item: Item) => void
  onClick?: (item: Item) => void
  autofocus?: boolean
  /** Card sits in "Continua a guardare" (its menu offers to remove it). */
  inResumeRow?: boolean
}

/**
 * tvOS-style card: it lifts with a spring, tilts toward the direction you
 * moved, catches a moving highlight, and the title logo floats above the art.
 */
export function Card({ item, variant, onFocus, onClick, autofocus, inResumeRow }: Props) {
  const { api, push, openMenu } = useApp()
  const [failed, setFailed] = useState(false)
  const [logoFailed, setLogoFailed] = useState(false)

  // Landscape cards for films and series: clean backdrop + floating title logo.
  // (Jellyfin "Thumb" art usually has the title printed on it, so it goes without the logo.)
  const clean = variant === 'landscape' && item.Type !== 'Episode' ? backdropUrl(api, item, 720) : undefined
  const logo = clean && !logoFailed ? logoUrl(api, item, 500) : undefined
  const src = variant === 'poster' ? posterUrl(api, item, 400)
    : (logo ? clean : undefined) || landscapeUrl(api, item, 720) || posterUrl(api, item, 500)
  const progress = item.UserData?.PlayedPercentage
  const played = item.UserData?.Played
  const unplayed = item.UserData?.UnplayedItemCount

  const title = item.Type === 'Episode' ? (item.SeriesName || item.Name) : item.Name
  let sub = item.Type === 'Episode'
    ? `${episodeLabel(item)} · ${item.Name}`
    : [item.ProductionYear, item.Genres?.[0]].filter(Boolean).join(' · ')
  if (variant === 'resume') {
    const left = remainingLabel(item)
    sub = [left ? t('card.resumeLeft', { time: remainingTime(item) }) : t('card.next'), item.Type === 'Episode' ? `${episodeLabel(item)} · ${item.Name}` : ''].filter(Boolean).join('  ·  ')
  }

  return (
    <div class={'card-wrap ' + variant + (logo ? ' has-logo' : '')}>
      <button
        data-nav
        {...(autofocus ? { 'data-autofocus': '' } : {})}
        class={'card tilt ' + variant}
        onFocus={() => onFocus && onFocus(item)}
        onClick={() => (onClick ? onClick(item) : push({ name: 'details', id: item.Id }))}
        {...{ ontvlongpress: (e: Event) => { e.preventDefault(); openMenu(item, { inResume: !!inResumeRow }) } }}
      >
        {src && !failed
          ? <img class="card-bg" src={src} loading="lazy" alt="" onError={() => setFailed(true)} />
          : <div class="card-fallback"><span>{title}</span></div>}
        {logo ? <span class="card-grad" /> : null}
        {logo ? <img class="card-logo" src={logo} alt={title} onError={() => setLogoFailed(true)} /> : null}
        <span class="gloss" />
        {played ? <span class="badge-played">✓</span> : null}
        {!played && unplayed ? <span class="badge-count">{unplayed}</span> : null}
        {progress && !played ? <span class="progress"><span style={{ width: Math.max(4, progress) + '%' }} /></span> : null}
      </button>
      <div class="card-caption">
        <div class="card-title">{variant === 'episode' ? `${item.IndexNumber ?? ''}. ${item.Name}` : title}</div>
        {variant !== 'episode' && sub ? <div class="card-sub">{sub}</div> : null}
      </div>
    </div>
  )
}
