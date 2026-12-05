import { useEffect, useState } from 'preact/hooks'
import { backdropUrl, logoUrl } from '../api/jellyfin'
import type { Item } from '../api/types'
import { useApp } from '../store'
import { locale } from '../i18n'

const STEP_MS = 12000

/** Idle screensaver: your library's artwork drifting full screen, with a clock. */
export function Screensaver() {
  const { api } = useApp()
  const [items, setItems] = useState<Item[]>([])
  const [i, setI] = useState(0)
  const [now, setNow] = useState(new Date())

  useEffect(() => {
    api.items({ includeItemTypes: 'Movie,Series', recursive: true, sortBy: 'Random', limit: 40, imageTypes: 'Backdrop' })
      .then((r) => setItems(r.Items.filter((x) => x.BackdropImageTags?.length)))
      .catch(() => undefined)
    const clock = window.setInterval(() => setNow(new Date()), 10000)
    return () => clearInterval(clock)
  }, [])

  useEffect(() => {
    if (items.length < 2) return
    const t = window.setTimeout(() => setI((x) => (x + 1) % items.length), STEP_MS)
    return () => clearTimeout(t)
  }, [i, items.length])

  const cur = items[i]
  const logo = cur ? logoUrl(api, cur, 700) : undefined
  return (
    <div class="saver">
      {items.map((it, j) => (
        Math.abs(j - i) <= 1 || (i === 0 && j === items.length - 1) ? (
          <div key={it.Id} class={'saver-img' + (j === i ? ' on' : '')}
            style={{ backgroundImage: `url("${backdropUrl(api, it)}")` }} />
        ) : null
      ))}
      <div class="saver-shade" />
      <div class="saver-clock">{now.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</div>
      {cur ? (
        <div class="saver-name" key={cur.Id}>
          {logo ? <img src={logo} alt="" /> : null}
          <span>{cur.Name}{cur.ProductionYear ? ` · ${cur.ProductionYear}` : ''}</span>
        </div>
      ) : null}
    </div>
  )
}
