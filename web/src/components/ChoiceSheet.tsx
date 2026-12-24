import { useLayoutEffect, useRef } from 'preact/hooks'
import { focusFirst } from '../nav/focus'
import type { Choice } from '../store'
import { Icon } from './Icon'

/** Pick one value from a list; the one in use has a tick. */
export function ChoiceSheet({ choice, onClose }: { choice: Choice; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (root.current) focusFirst(root.current) }, [])
  return (
    <div class="menu-layer" data-nav-layer>
      <div class="menu-scrim" onClick={onClose} />
      <div class="menu" ref={root}>
        <div class="menu-title choice-title">{choice.title}</div>
        <div class="menu-list choice-list" data-nav-group data-scroll="y" data-scroll-offset="16">
          {choice.options.map((o, i) => (
            <button key={i} data-nav class="menu-item" data-autofocus={i === choice.selected ? true : undefined}
              onClick={() => { onClose(); choice.onPick(i) }}>
              <span class="choice-label">{o}</span>
              {i === choice.selected ? <span class="menu-value"><Icon name="check" class="choice-tick" /></span> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
