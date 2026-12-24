import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Item, MediaStream } from '../api/types'
import { languageName, t } from '../i18n'
import { focusFirst } from '../nav/focus'
import { estimate, findDownload, formatBytes, freeSpace, originalSource, qualitiesFor, qualityLabel, startDownload, type Quality } from '../offline'
import { findPicked, findTrack, pickedTrack, streamLabel, type PickedTrack } from '../screens/playback'
import { useApp } from '../store'
import { Icon } from './Icon'

/** "Download": pick the audio and the quality for one title or a whole season. */
export function DownloadSheet({ items, title, onClose }: { items: Item[]; title: string; onClose: () => void }) {
  const { api, session, toast, choose } = useApp()
  const [full, setFull] = useState<Item[] | null>(null)
  const [audio, setAudio] = useState<PickedTrack | undefined>(undefined)
  /** The audio was picked here, it isn't just the usual one. */
  const [picked, setPicked] = useState(false)
  const [busy, setBusy] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const free = useMemo(freeSpace, [])

  // Sizes and tracks are not in the lists: ask for them. Episodes already on the device are left out.
  useEffect(() => {
    const todo = items.filter((i) => !findDownload(session, i.Id))
    Promise.all(todo.map((i) => (originalSource(i) ? i : api.item(i.Id)))).then(async (list) => {
      const src = list[0] && originalSource(list[0])
      const want = list[0]?.SeriesId ? await api.seriesTracks(list[0].SeriesId) : {}
      const streams = (src?.MediaStreams || []).filter((s) => s.Type === 'Audio')
      const def = (want.audio && findTrack(streams, want.audio)) || streams.find((s) => s.Index === src!.DefaultAudioStreamIndex) || streams[0]
      setAudio(def && pickedTrack(def))
      setFull(list)
    }).catch(() => { toast(t('app.opFailed')); onClose() })
  }, [])
  useEffect(() => { requestAnimationFrame(() => root.current && focusFirst(root.current)) }, [!!full])

  const streams = (full?.[0] && originalSource(full[0])?.MediaStreams) || []
  const audios = streams.filter((s) => s.Type === 'Audio')
  const current = audio && findPicked(audios, audio)
  /** Just the language, unless the file has more than one track in it. */
  const audioLabel = (s: MediaStream) => {
    const lang = s.Language ? languageName(s.Language) : t('dl.unknown')
    return audios.filter((x) => (x.Language || '') === (s.Language || '')).length > 1 ? streamLabel(s) : lang
  }
  const pictureSubs = streams.some((s) => s.Type === 'Subtitle' && !s.IsTextSubtitleStream)

  async function go(q: Quality) {
    if (busy || !full) return
    let failed = 0
    for (let i = 0; i < full.length; i++) {
      setBusy(i + 1)
      // One at a time and in order, so the first episodes are ready first.
      try { await startDownload(api, full[i].Id, q, audio, picked) } catch { failed++ }
    }
    toast(failed ? t('dl.someFailed', { n: failed }) : t('dl.started'))
    onClose()
  }

  return (
    <div class="menu-layer" data-nav-layer>
      <div class="menu-scrim" onClick={() => { if (!busy) onClose() }} />
      <div class="menu" ref={root}>
        <div class="menu-title">{t('dl.download')}</div>
        <div class="dim small" style={{ marginBottom: '2.4rem' }}>{title}{full && full.length > 1 ? ' · ' + t('dl.episodes', { n: full.length }) : ''}</div>
        {!full ? <div class="dim">{t('app.loading')}</div> : !full.length ? <div class="dim">{t('dl.allThere')}</div> : (
          <div class="menu-list" data-nav-group>
            {audios.length > 1 && current ? (
              <button data-nav class="menu-item" data-no-autofocus disabled={!!busy} onClick={() => choose({
                title: t('dl.audio'), options: audios.map(audioLabel), selected: audios.indexOf(current),
                onPick: (i) => { setAudio(pickedTrack(audios[i])); setPicked(true) },
              })}>
                <Icon name="audio" /> {t('dl.audio')}<span class="menu-value choice-label">{audioLabel(current)}</span>
              </button>
            ) : null}
            {qualitiesFor(full).map((q) => {
              const size = full.reduce((n, it) => n + estimate(it, q), 0)
              const fits = !size || size < free - 300e6
              return (
                <button data-nav class="menu-item" disabled={!!busy || !fits} onClick={() => go(q)}>
                  <Icon name="download" /> {qualityLabel(q)}
                  <span class="menu-value">{!fits ? t('dl.noSpace') + ' · ' : ''}{size ? (q === 'original' ? '' : '~') + formatBytes(size) : ''}</span>
                </button>
              )
            })}
            <p class="menu-note">
              {busy ? t('dl.preparing', { n: busy, of: full.length }) + ' ' : ''}
              {qualitiesFor(full).length > 1 ? t('dl.reducedNote') + (pictureSubs ? ' ' + t('dl.pictureSubs') : '') + ' ' : ''}{t('dl.free', { size: formatBytes(free) })}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
