/**
 * Spatial navigation for the TV remote.
 *
 * - Any element with [data-nav] is focusable with the arrow keys.
 * - The active layer is the last [data-nav-layer] in the DOM (modals, player).
 * - [data-nav-group] remembers the last focused child, so going up and down
 *   between shelves returns to the card you left (like tvOS).
 * - [data-scroll="x"] containers keep the focused card at their left padding;
 *   [data-scroll="y"] containers keep the focused row near the top.
 */

type Dir = 'left' | 'right' | 'up' | 'down'
const KEY_DIR: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
const memory = new WeakMap<Element, HTMLElement>()

function layer(): ParentNode {
  const layers = document.querySelectorAll('[data-nav-layer]')
  return layers.length ? layers[layers.length - 1] : document
}

function candidates(): HTMLElement[] {
  return Array.prototype.slice.call(layer().querySelectorAll('[data-nav]'))
    .filter((el: HTMLElement) => !el.hasAttribute('disabled') && el.offsetParent !== null)
}

export function current(): HTMLElement | null {
  const a = document.activeElement as HTMLElement | null
  return a && a.hasAttribute('data-nav') ? a : null
}

export function focusEl(el: HTMLElement | null | undefined, opts: { instant?: boolean; dir?: Dir } = {}) {
  if (!el) return
  try { el.focus({ preventScroll: true }) } catch { el.focus() }
  const group = el.closest('[data-nav-group]')
  if (group) memory.set(group, el)
  reveal(el, !!opts.instant)
  if (opts.dir) { tilt(el, opts.dir); tick() }
}

/* ---------- tvOS-style depth: tilt toward the move, then settle and sway ---------- */
let tilted: HTMLElement | null = null
function tilt(el: HTMLElement, dir: Dir) {
  if (tilted && tilted !== el) { tilted.classList.remove('idle'); clearTimeout((tilted as any).__tilt) }
  tilted = el
  if (!el.classList.contains('tilt')) return
  const t = ({ left: [0, 7], right: [0, -7], up: [-6, 0], down: [6, 0] } as Record<Dir, number[]>)[dir]
  const set = (rx: number, ry: number) => {
    el.style.setProperty('--rx', rx + 'deg'); el.style.setProperty('--ry', ry + 'deg')
    el.style.setProperty('--px', (ry * -0.14) + 'rem'); el.style.setProperty('--py', (rx * 0.14) + 'rem')
    el.style.setProperty('--gx', (50 - ry * 6) + '%'); el.style.setProperty('--gy', (rx * 6) + '%')
  }
  el.classList.remove('idle')
  set(t[0], t[1])
  clearTimeout((el as any).__tilt)
  ;(el as any).__tilt = window.setTimeout(() => {
    set(0, 0)
    ;(el as any).__tilt = window.setTimeout(() => { if (document.activeElement === el) el.classList.add('idle') }, 700)
  }, 380)
}

/* ---------- Optional navigation click sound ---------- */
let soundOn = false
let audio: AudioContext | null = null
export function setNavSound(on: boolean) { soundOn = on }
function tick() {
  if (!soundOn) return
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext
    audio = audio || new Ctx()
    const a = audio!
    const o = a.createOscillator(), g = a.createGain()
    o.type = 'sine'; o.frequency.value = 1900
    g.gain.setValueAtTime(0.04, a.currentTime)
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.035)
    o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.04)
  } catch { /* no audio */ }
}

/** Focus the [data-autofocus] element in the active layer, else the first focusable (never inside [data-no-autofocus]). */
export function focusFirst(root?: ParentNode) {
  const scope = root || layer()
  const visible = (sel: string) => Array.prototype.slice.call(scope.querySelectorAll(sel))
    .find((e: HTMLElement) => e.offsetParent !== null && !e.closest('[data-no-autofocus]')) as HTMLElement | undefined
  focusEl(visible('[data-autofocus]') || visible('[data-nav]'), { instant: true })
}

/*
 * Where focus was last seen, so that when that card disappears (removed, deleted) focus goes to its
 * neighbour in the same row, or to the row that took its place if the row is gone.
 */
export interface Spot { el: HTMLElement; group: Element | null; index: number; scroller: Element | null; rowIndex: number }
let spot: Spot | null = null
const navsIn = (root: ParentNode): HTMLElement[] => Array.prototype.slice.call(root.querySelectorAll('[data-nav]'))
  .filter((e: HTMLElement) => !e.hasAttribute('disabled') && e.offsetParent !== null && !e.closest('[data-no-autofocus]'))
function rememberSpot(el: HTMLElement) {
  if (el.closest('[data-nav-layer]')) return   // menus close: what counts is the card underneath
  spot = spotOf(el)
}
/** Where an element is now, to come back to it (or to what took its place) later. */
export function spotOf(el: HTMLElement): Spot {
  const group = el.closest('[data-nav-group]')
  const row = el.closest('[data-row]')
  const scroller = row ? row.closest('[data-scroll="y"]') : null
  return {
    el, group, index: group ? navsIn(group).indexOf(el) : 0, scroller,
    rowIndex: scroller ? Array.prototype.indexOf.call(scroller.querySelectorAll('[data-row]'), row) : -1,
  }
}
/** Focus a remembered place again: the same element, or its neighbour if it is gone. False if nothing is left there. */
export function focusSpot(s: Spot): boolean {
  const el = s.el.isConnected ? s.el : neighbour(s)
  if (!el) return false
  focusEl(el, { instant: true })
  return document.activeElement === el
}
function neighbour(spot: Spot | null): HTMLElement | undefined {
  if (!spot || spot.el.isConnected) return undefined
  const here = layer() as Node
  if (spot.group && spot.group.isConnected && here.contains(spot.group)) {
    const list = navsIn(spot.group)
    if (list.length) return list[Math.max(0, Math.min(spot.index, list.length - 1))]
  }
  if (spot.scroller && spot.scroller.isConnected && here.contains(spot.scroller)) {
    const rows = spot.scroller.querySelectorAll('[data-row]')
    for (let i = Math.min(spot.rowIndex, rows.length - 1); i >= 0; i--) {
      const list = navsIn(rows[i])
      if (list.length) return list[0]
    }
  }
  return undefined
}

/** Keep focus valid after re-renders: if the focused node vanished, go to its neighbour, else pick something. */
export function ensureFocus() {
  const a = document.activeElement as HTMLElement | null
  const inLayer = a && a !== document.body && (layer() as Node).contains(a) && a.hasAttribute('data-nav')
  if (inLayer) { rememberSpot(a!); return }
  const next = neighbour(spot)
  if (next) focusEl(next, { instant: true })
  else focusFirst()
}

function center(r: ClientRect) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }

function move(dir: Dir): boolean {
  const from = current()
  if (!from) { focusFirst(); return true }
  const fr = from.getBoundingClientRect()
  const fc = center(fr)
  let best: HTMLElement | null = null
  let bestScore = Infinity

  for (const el of candidates()) {
    if (el === from) continue
    const r = el.getBoundingClientRect()
    const c = center(r)
    let primary: number, secondary: number, overlap: boolean
    if (dir === 'right') { if (r.left < fr.right - 4 && c.x <= fc.x + 4) continue; primary = Math.max(0, r.left - fr.right); secondary = Math.abs(c.y - fc.y); overlap = r.top < fr.bottom && r.bottom > fr.top }
    else if (dir === 'left') { if (r.right > fr.left + 4 && c.x >= fc.x - 4) continue; primary = Math.max(0, fr.left - r.right); secondary = Math.abs(c.y - fc.y); overlap = r.top < fr.bottom && r.bottom > fr.top }
    else if (dir === 'down') { if (r.top < fr.bottom - 4 && c.y <= fc.y + 4) continue; primary = Math.max(0, r.top - fr.bottom); secondary = Math.abs(c.x - fc.x); overlap = r.left < fr.right && r.right > fr.left }
    else { if (r.bottom > fr.top + 4 && c.y >= fc.y - 4) continue; primary = Math.max(0, fr.top - r.bottom); secondary = Math.abs(c.x - fc.x); overlap = r.left < fr.right && r.right > fr.left }
    // Left/right never leave the row: at the end of a shelf nothing happens (like tvOS),
    // instead of jumping to a far card of another row.
    if ((dir === 'left' || dir === 'right') && !overlap) continue
    const score = primary + secondary * (overlap ? 0.5 : 3)
    if (score < bestScore) { bestScore = score; best = el }
  }
  if (!best) {
    from.dispatchEvent(new CustomEvent('tvedge', { bubbles: true, cancelable: true, detail: { dir } }))
    return false
  }

  // Entering a different group with memory: restore its last focused element.
  const fromGroup = from.closest('[data-nav-group]')
  const toGroup = best.closest('[data-nav-group]')
  if (toGroup && toGroup !== fromGroup && (dir === 'up' || dir === 'down')) {
    const remembered = memory.get(toGroup)
    if (remembered && remembered.isConnected && toGroup.contains(remembered)) best = remembered
  }
  focusEl(best, { dir })
  return true
}

function animateScroll(el: Element, prop: 'scrollLeft' | 'scrollTop', to: number, instant: boolean) {
  const node = el as HTMLElement
  const from = node[prop]
  // Never aim past the end of the content (the last row can't be scrolled to the top): an
  // unreachable target would restart a pointless animation at every key press.
  const max = prop === 'scrollTop' ? node.scrollHeight - node.clientHeight : node.scrollWidth - node.clientWidth
  to = Math.max(0, Math.min(to, max))
  // Stop the scroll in progress first, also when jumping: left running, it would carry the page away from here.
  const prev = (node as any).__anim
  if (prev) cancelAnimationFrame(prev)
  if (instant || Math.abs(to - from) < 1) { node[prop] = to; return }
  const start = performance.now(), dur = 320
  const step = (t: number) => {
    // The first frame's timestamp can be slightly older than `start`: never go backwards.
    const k = Math.max(0, Math.min(1, (t - start) / dur))
    const e = 1 - Math.pow(1 - k, 3)
    node[prop] = from + (to - from) * e
    if (k < 1) (node as any).__anim = requestAnimationFrame(step)
  }
  ;(node as any).__anim = requestAnimationFrame(step)
}

function offsetWithin(el: HTMLElement, container: Element, axis: 'x' | 'y'): number {
  let off = 0
  let n: HTMLElement | null = el
  while (n && n !== container) {
    off += axis === 'x' ? n.offsetLeft : n.offsetTop
    n = n.offsetParent as HTMLElement | null
  }
  return off
}

/* ---------- Touch ----------
 * With a finger the page scrolls natively and nothing is "selected": focus still follows the taps
 * (so a keyboard or remote can take over at any time) but it never moves the page.
 * <html class="touch"> switches the styles.
 */
let touch = false
export const isTouch = () => touch
export function setTouch(on: boolean) {
  if (touch === on) return
  touch = on
  document.documentElement.classList.toggle('touch', on)
  window.dispatchEvent(new Event('aurora-touch'))
}

export function reveal(el: HTMLElement, instant = false, axes: 'xy' | 'x' = 'xy', evenTouch = false) {
  if (touch && !evenTouch) return
  let node: Element | null = el.parentElement
  while (node) {
    const mode = node.getAttribute('data-scroll')
    if (mode === 'x') {
      const pad = parseFloat(getComputedStyle(node).paddingLeft) || 0
      const left = offsetWithin(el, node, 'x')
      const viewW = (node as HTMLElement).clientWidth
      const cur = (node as HTMLElement).scrollLeft
      // Only scroll when the card would leave the visible track.
      if (left - pad < cur || left + el.offsetWidth + pad > cur + viewW) animateScroll(node, 'scrollLeft', left - pad, instant)
    } else if (mode === 'y' && axes === 'xy') {
      const anchor = (el.closest('[data-row]') as HTMLElement) || el
      const offset = parseFloat(node.getAttribute('data-scroll-offset') || '0') * remPx()
      const top = offsetWithin(anchor, node, 'y')
      if (anchor.hasAttribute('data-row-top')) animateScroll(node, 'scrollTop', 0, instant)
      else animateScroll(node, 'scrollTop', top - offset, instant)
    }
    node = node.parentElement
  }
}

export function remPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
}

let started = false
export function startNavigation(onBack: () => void) {
  if (started) return
  started = true
  document.addEventListener('keydown', (e) => {
    const dir = KEY_DIR[e.key] || KEY_DIR[({ 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' } as any)[e.keyCode]]
    const target = e.target as HTMLElement
    const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')

    if (dir && !isInput) setTouch(false)
    if (dir) {
      if (isInput && (dir === 'left' || dir === 'right')) {
        const inp = target as HTMLInputElement
        const atStart = inp.selectionStart === 0 && inp.selectionEnd === 0
        const atEnd = inp.selectionStart === inp.value.length
        if ((dir === 'left' && !atStart) || (dir === 'right' && !atEnd)) return
      }
      if ((e as any).__handled) return
      if (move(dir)) e.preventDefault()
      else e.preventDefault()
      return
    }
    if (e.key === 'Enter' || e.keyCode === 13) {
      if (isInput) return
      const el = current()
      if (!el) return
      e.preventDefault()
      // Click on release; holding OK (~600 ms) is a long press.
      // While OK is held the remote keeps sending keydowns (not always flagged
      // as repeats; Android waits ~500 ms before repeating): they all belong to the
      // same press, even after a long press opened a menu and moved focus.
      // A keyup ends the press; the 1 s gap only guards against a lost keyup.
      const now = Date.now()
      const held = pressEl !== null && now - lastDown < 1000
      lastDown = now
      if (held) return
      pressEl = el
      longFired = false
      clearTimeout(pressTimer)
      pressTimer = window.setTimeout(() => { if (pressEl === el) fireLong(el) }, 600)
      return
    }
    if (e.key === 'ContextMenu' || e.key === 'm' || e.keyCode === 82 || e.key === 'Info') {
      const el = current()
      if (el && !isInput) { e.preventDefault(); el.dispatchEvent(new CustomEvent('tvlongpress', { bubbles: true })) }
      return
    }
    if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.keyCode === 461 || e.keyCode === 10009 ||
        (e.key === 'Backspace' && !isInput)) {
      e.preventDefault()
      onBack()
    }
  })
  // LG Magic Remote: pointing at an element focuses it (clicks already work as clicks),
  // and the scroll wheel moves up/down like the arrow keys.
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement
    if (el.hasAttribute && el.hasAttribute('data-nav')) rememberSpot(el)
  })
  let lastX = -1, lastY = -1
  document.addEventListener('mousemove', (e) => {
    if (e.clientX === lastX && e.clientY === lastY) return   // some TVs re-fire without moving
    lastX = e.clientX; lastY = e.clientY
    const el = (e.target as HTMLElement).closest ? (e.target as HTMLElement).closest('[data-nav]') as HTMLElement | null : null
    if (el && el !== document.activeElement && (layer() as Node).contains(el)) {
      // Pointing only highlights: it never scrolls the page up/down (a slight move would drag
      // everything) and screens don't react to it like to a navigation. Only a card cut off at
      // the side of its shelf is nudged into view. The wheel and the arrows do the scrolling.
      pointerFocusing = true
      try { el.focus({ preventScroll: true }) } catch { el.focus() } finally { pointerFocusing = false }
      reveal(el, false, 'x')
    }
  })
  let wheelAt = 0
  document.addEventListener('wheel', (e) => {
    const now = Date.now()
    if (now - wheelAt < 220 || Math.abs(e.deltaY) < 4) return
    wheelAt = now
    move(e.deltaY > 0 ? 'down' : 'up')
  }, { passive: true })

  // Magic Remote / mouse: holding the click (~600 ms) on an element with a long-press action
  // opens it, like holding OK. Releasing then does not also click.
  let ptrEl: HTMLElement | null = null
  let ptrTimer: number | undefined
  let ptrFired = false
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    const el = (e.target as HTMLElement).closest ? (e.target as HTMLElement).closest('[data-nav]') as HTMLElement | null : null
    ptrFired = false
    clearTimeout(ptrTimer)
    if (!el) return
    ptrEl = el
    ptrTimer = window.setTimeout(() => {
      if (ptrEl !== el) return
      if (!el.dispatchEvent(new CustomEvent('tvlongpress', { bubbles: true, cancelable: true }))) ptrFired = true
    }, 600)
  }, true)
  document.addEventListener('mouseup', () => {
    clearTimeout(ptrTimer)
    ptrEl = null
    window.setTimeout(() => { ptrFired = false }, 0)   // after the click that follows the release
  }, true)
  document.addEventListener('click', (e) => {
    if (ptrFired) { ptrFired = false; e.preventDefault(); e.stopPropagation() }
  }, true)

  // Finger: holding a card opens its menu (the browser sends no mousedown until the finger is lifted).
  let tEl: HTMLElement | null = null
  let tTimer: number | undefined
  let tFired = false
  let tx = 0, ty = 0
  const cancelHold = () => { clearTimeout(tTimer); tEl = null }
  document.addEventListener('touchstart', (e) => {
    setTouch(true)
    tFired = false
    cancelHold()
    if (e.touches.length !== 1) return
    const el = (e.target as HTMLElement).closest('[data-nav]') as HTMLElement | null
    if (!el) return
    tEl = el; tx = e.touches[0].clientX; ty = e.touches[0].clientY
    tTimer = window.setTimeout(() => {
      if (tEl !== el) return
      try { el.focus({ preventScroll: true }) } catch { el.focus() }
      if (!el.dispatchEvent(new CustomEvent('tvlongpress', { bubbles: true, cancelable: true }))) tFired = true
    }, 500)
  }, { passive: true, capture: true })
  document.addEventListener('touchmove', (e) => {
    const p = e.touches[0]
    if (tEl && p && Math.abs(p.clientX - tx) + Math.abs(p.clientY - ty) > 12) cancelHold()
  }, { passive: true, capture: true })
  document.addEventListener('touchcancel', cancelHold, true)
  document.addEventListener('touchend', (e) => {
    cancelHold()
    if (tFired) { tFired = false; e.preventDefault() }   // lifting the finger after a hold is not a tap
  }, { passive: false, capture: true } as AddEventListenerOptions)
  document.addEventListener('contextmenu', (e) => {
    if (touch && !(e.target as HTMLElement).closest('input')) e.preventDefault()
  })

  document.addEventListener('keyup', (e) => {
    if (!(e.key === 'Enter' || e.keyCode === 13)) return
    const el = pressEl
    pressEl = null
    clearTimeout(pressTimer)
    // After a long press the release does nothing: the menu waits for a new press.
    if (el && !longFired && el === current()) el.click()
  })
}

let lastDown = 0
let pointerFocusing = false
/** True while focus is being moved by the Magic Remote pointer (not by a key). */
export const isPointerFocus = () => pointerFocusing
let pressEl: HTMLElement | null = null
let pressTimer: number | undefined
let longFired = false

function fireLong(el: HTMLElement) {
  if (longFired) return
  longFired = true
  clearTimeout(pressTimer)
  const ev = new CustomEvent('tvlongpress', { bubbles: true, cancelable: true })
  // Elements without a long-press action just get a normal click.
  if (el.dispatchEvent(ev)) el.click()
}
