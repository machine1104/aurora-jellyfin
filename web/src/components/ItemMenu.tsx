import { useEffect, useRef, useState } from 'preact/hooks'
import { episodeLabel, posterUrl, TICKS_PER_MS } from '../api/jellyfin'
import type { Item } from '../api/types'
import { focusFirst } from '../nav/focus'
import { canDownload, findDownload } from '../offline'
import { useApp } from '../store'
import { Icon } from './Icon'
import { t } from '../i18n'

interface Props {
  item: Item
  startConfirm?: boolean
  /** Opened from a "Continua a guardare" card: always offer to remove it. */
  inResume?: boolean
  onClose: () => void
  /** Called after the item changed (watched, favorite) or was deleted. */
  onChanged: (item: Item, deleted?: boolean) => void
}

/** tvOS-style context menu, opened by holding OK on any card or by the "…" button. */
export function ItemMenu({ item, startConfirm, inResume, onClose, onChanged }: Props) {
  const { api, push, toast, session, openDownload } = useApp()
  const [confirmDelete, setConfirmDelete] = useState(!!startConfirm)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    requestAnimationFrame(() => root.current && focusFirst(root.current))
  }, [confirmDelete])

  const played = !!item.UserData?.Played
  const fav = !!item.UserData?.IsFavorite
  const pos = item.UserData?.PlaybackPositionTicks || 0
  const playable = item.Type === 'Movie' || item.Type === 'Episode' || item.Type === 'Video'
  const title = item.Type === 'Episode' ? `${item.SeriesName} · ${episodeLabel(item)}` : item.Name
  const poster = posterUrl(api, item, 300)

  async function run(fn: () => Promise<unknown>, done: Item, msg: string) {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      onChanged(done)
      toast(msg)
      onClose()
    } catch {
      toast(t('app.opFailed'))
    } finally { setBusy(false) }
  }

  async function doDelete() {
    if (busy) return
    setBusy(true)
    try {
      await api.deleteItem(item.Id)
      toast(t('menu.deleted', { name: item.Name }))
      onChanged(item, true)
      onClose()
    } catch (e: any) {
      toast(e && e.status === 401 || e && e.status === 403 ? t('menu.noPermission') : t('menu.deleteFailed'))
      setBusy(false)
    }
  }

  const go = (fn: () => void) => () => { onClose(); fn() }

  return (
    <div class="menu-layer" data-nav-layer>
      <div class="menu-scrim" onClick={onClose} />
      <div class="menu" ref={root}>
        <div class="menu-head">
          {poster ? <img src={poster} alt="" /> : null}
          <div>
            <div class="menu-title">{title}</div>
            {item.Type === 'Episode' ? <div class="dim small">{item.Name}</div> : null}
            {item.ProductionYear && item.Type !== 'Episode' ? <div class="dim small">{item.ProductionYear}</div> : null}
          </div>
        </div>

        {!confirmDelete ? (
          <div class="menu-list" data-nav-group>
            {playable ? (
              <button data-nav data-autofocus class="menu-item"
                onClick={go(() => push({ name: 'player', id: item.Id, startMs: pos / TICKS_PER_MS }))}>
                <Icon name="play" /> {pos > 0 ? t('action.resume') : t('action.play')}
              </button>
            ) : null}
            {playable && pos > 0 ? (
              <button data-nav class="menu-item" onClick={go(() => push({ name: 'player', id: item.Id, startMs: 0, fromStart: true }))}>
                <Icon name="restart" /> {t('action.playFromStart')}
              </button>
            ) : null}
            {pos > 0 || inResume ? (
              <button data-nav class="menu-item"
                onClick={() => run(async () => { if (pos > 0) await api.clearProgress(item.Id); await api.hideResume(item.Id) },
                  { ...item, UserData: { ...item.UserData, PlaybackPositionTicks: 0, PlayedPercentage: 0 } },
                  t('action.removedFromContinue'))}>
                <Icon name="close" /> {t('action.removeFromContinue')}
              </button>
            ) : null}
            <button data-nav {...(!playable ? { 'data-autofocus': '' } : {})} class="menu-item" onClick={go(() => push({ name: 'details', id: item.Id }))}>
              <Icon name="info" /> {t('action.details')}
            </button>
            {item.Type === 'Episode' && item.SeriesId ? (
              <button data-nav class="menu-item" onClick={go(() => push({ name: 'details', id: item.SeriesId! }))}>
                <Icon name="tv" /> {t('action.goToSeries')}
              </button>
            ) : null}
            <button data-nav class="menu-item"
              onClick={() => run(() => api.setPlayed(item.Id, !played),
                { ...item, UserData: { ...item.UserData, Played: !played, PlaybackPositionTicks: 0, PlayedPercentage: 0 } },
                played ? t('action.markedUnwatched') : t('action.markedWatched'))}>
              <Icon name={played ? 'eyeOff' : 'check'} /> {played ? t('action.markUnwatched') : t('action.markWatched')}
            </button>
            <button data-nav class="menu-item"
              onClick={() => run(() => api.setFavorite(item.Id, !fav),
                { ...item, UserData: { ...item.UserData, IsFavorite: !fav } },
                fav ? t('action.removedFavorite') : t('action.addedFavorite'))}>
              <Icon name={fav ? 'heart' : 'heartOutline'} /> {fav ? t('action.removeFavorite') : t('action.addFavorite')}
            </button>
            {canDownload && playable && item.CanDownload !== false ? (
              findDownload(session, item.Id)
                ? <button data-nav class="menu-item" onClick={go(() => push({ name: 'downloads' }))}><Icon name="download" /> {t('dl.open')}</button>
                : <button data-nav class="menu-item" onClick={go(() => openDownload([item], title))}><Icon name="download" /> {t('dl.download')}</button>
            ) : null}
            {item.CanDelete ? (
              <button data-nav class="menu-item danger" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" /> {t('menu.deleteEllipsis')}
              </button>
            ) : null}
          </div>
        ) : (
          <div class="menu-list" data-nav-group>
            <p class="menu-warning">
              {t('menu.deleteQuestion', { name: item.Type === 'Episode' ? `${episodeLabel(item)} · ${item.Name}` : item.Name })}
              {' '}{item.Type === 'Series' || item.Type === 'Season' ? t('menu.deleteSeries') : t('menu.deleteFile')}
              {' '}{t('menu.cannotUndo')}
            </p>
            <button data-nav data-autofocus class="menu-item" onClick={() => setConfirmDelete(false)}>{t('app.cancel')}</button>
            <button data-nav class="menu-item danger" disabled={busy} onClick={doDelete}>
              <Icon name="trash" /> {busy ? t('menu.deleting') : t('menu.deleteForever')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
