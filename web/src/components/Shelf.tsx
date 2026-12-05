import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Item } from '../api/types'
import { Card, type CardVariant } from './Card'

interface Props {
  title: string
  items: Item[]
  variant: CardVariant
  onFocus?: (item: Item) => void
  onClick?: (item: Item) => void
  autofocusFirst?: boolean
  inResumeRow?: boolean
  children?: ComponentChildren
}

/** A horizontal row of cards that scrolls to keep focus in view. */
export function Shelf({ title, items, variant, onFocus, onClick, autofocusFirst, inResumeRow }: Props) {
  if (!items.length) return null
  return (
    <section class="shelf" data-row>
      <h2 class="shelf-title">{title}</h2>
      <div class="shelf-track" data-scroll="x" data-nav-group>
        {items.map((it, i) => (
          <Card key={it.Id} item={it} variant={variant} onFocus={onFocus} onClick={onClick} autofocus={autofocusFirst && i === 0} inResumeRow={inResumeRow} />
        ))}
      </div>
    </section>
  )
}

/**
 * Full-screen artwork behind a page. Two layers cross-fade so it never pops;
 * `kenburns` adds the slow Apple TV zoom, `dim` darkens it (0–1).
 */
export function Backdrop({ src, dim = 0, kenburns }: { src?: string; dim?: number; kenburns?: boolean }) {
  return (
    <div class={'backdrop' + (kenburns ? ' kenburns' : '')}>
      <BackdropLayers src={src} />
      <div class="backdrop-shade" />
      <div class="backdrop-dim" style={{ opacity: dim }} />
    </div>
  )
}

function BackdropLayers({ src }: { src?: string }) {
  const [layers, setLayers] = useState<{ a?: string; b?: string; front: 'a' | 'b' }>({ front: 'a' })
  const latest = useRef(src)
  latest.current = src

  useEffect(() => {
    if (!src) return
    const img = new Image()
    const swap = () => {
      if (latest.current !== src) return
      setLayers((l) => {
        if ((l.front === 'a' ? l.a : l.b) === src) return l
        return l.front === 'a' ? { ...l, b: src, front: 'b' } : { ...l, a: src, front: 'a' }
      })
    }
    // decode() makes the browser decode the big JPEG now, not while painting the cross-fade.
    img.onload = () => { if (img.decode) img.decode().then(swap, swap); else swap() }
    img.src = src
  }, [src])

  return (
    <>
      <div class={'backdrop-img' + (layers.front === 'a' ? ' visible' : '')} style={layers.a ? { backgroundImage: `url("${layers.a}")` } : undefined} />
      <div class={'backdrop-img' + (layers.front === 'b' ? ' visible' : '')} style={layers.b ? { backgroundImage: `url("${layers.b}")` } : undefined} />
    </>
  )
}
