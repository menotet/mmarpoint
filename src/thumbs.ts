// Slide list: selection, drag reordering, and slide-level operations.
import { withSlides } from './deck'
import * as canvas from './canvas'
import { overflowOf, type Overflow } from './overflow'
import { store } from './store'
import { h } from './ui'

const list = document.getElementById('thumbs')!
let cache: string[] = []

// ---- Content that does not fit ----
const found = new WeakMap<Element, Overflow | null>()
const pending = new Set<HTMLElement>()
let shownCss = ''
let timer = 0
/** Called when the result for the current slide may have changed. */
export const hooks = { checked: () => {} }

function check(el: HTMLElement) {
  pending.add(el)
  clearTimeout(timer)
  timer = window.setTimeout(measure, 120)
}
const checkAll = () => list.querySelectorAll<HTMLElement>('.thumb').forEach(check)
const SIDES = { top: '上', right: '右', bottom: '下', left: '左' }
const describe = (o: Overflow) => `内容がスライドの${SIDES[o.side]}に ${o.by}px はみ出しています`

/** In small portions, so large decks stay responsive. */
function measure() {
  const until = performance.now() + 8
  for (const el of pending) {
    pending.delete(el)
    if (!el.isConnected) continue
    const over = overflowOf(el.lastElementChild!, store.deck.width)
    found.set(el, over)
    el.classList.toggle('overflow', !!over)
    el.title = over ? describe(over) : ''
    if (performance.now() > until) break
  }
  if (pending.size) timer = window.setTimeout(measure, 0)
  hooks.checked()
}
/** Warning for the current slide, or an empty string. */
export function warning(): string {
  const el = list.querySelectorAll('.thumb')[store.current]
  const over = el && found.get(el)
  return over ? describe(over) : ''
}
// Pictures and fonts change the layout when they arrive.
list.addEventListener('load', (e) => {
  const el = (e.target as Element).closest<HTMLElement>('.thumb')
  if (el) check(el)
}, true)
document.fonts.addEventListener('loadingdone', checkAll)

export function render() {
  const { slides, width, height } = store.deck
  while (list.querySelectorAll('.thumb').length > slides.length) list.querySelector('.thumb:last-of-type')!.remove()
  const items = list.querySelectorAll<HTMLElement>('.thumb')
  slides.forEach((s, i) => {
    const el = items[i] ?? list.appendChild(h('div', { className: 'thumb' }, h('b', {}, String(i + 1)), h('div', { className: 'marpit' })))
    const view = el.lastElementChild as HTMLElement
    view.style.aspectRatio = `${width} / ${height}`
    if (!items[i] || cache[i] !== s.html) {
      view.innerHTML = s.html
      check(el)
    }
  })
  cache = slides.map((s) => s.html)
  if (shownCss !== store.deck.css) {
    shownCss = store.deck.css
    checkAll()
  }
  select()
}

export function select(reveal = false) {
  list.querySelectorAll('.thumb').forEach((el, i) => {
    const on = i === store.current
    el.setAttribute('aria-current', String(on))
    if (on && reveal) el.scrollIntoView({ block: 'nearest' })
  })
}

const go = (next: string, i: number) => {
  store.change(next)
  store.fresh()
  store.select(i)
}

export function insertSlide(source: string) {
  canvas.finish()
  const at = store.current + 1
  go(withSlides(store.fresh(), (p) => p.toSpliced(at, 0, source)), at)
}
export function duplicateSlide() {
  canvas.finish()
  const i = store.current
  go(withSlides(store.fresh(), (p) => p.toSpliced(i + 1, 0, p[i])), i + 1)
}
export function deleteSlide() {
  canvas.finish()
  const i = store.current
  go(withSlides(store.fresh(), (p) => (p.length > 1 ? p.toSpliced(i, 1) : [''])), Math.max(0, i - (i === store.deck.slides.length - 1 ? 1 : 0)))
}
export function moveSlide(from: number, to: number) {
  canvas.finish()
  if (to < 0 || to >= store.deck.slides.length || from === to) return
  go(withSlides(store.fresh(), (p) => {
    const next = p.toSpliced(from, 1)
    next.splice(to, 0, p[from])
    return next
  }), to)
}

list.addEventListener('pointerdown', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('.thumb')
  if (!el || e.button !== 0) return
  const all = [...list.querySelectorAll<HTMLElement>('.thumb')]
  const from = all.indexOf(el)
  canvas.selectObject(null)
  store.select(from)
  list.focus()
  let to = from
  let bar: HTMLElement | null = null
  const move = (ev: PointerEvent) => {
    if (!bar && Math.abs(ev.clientY - e.clientY) < 6) return
    bar ??= list.appendChild(h('div', { id: 'drop' }))
    el.classList.add('dragging')
    const edge = list.getBoundingClientRect()
    if (ev.clientY < edge.top + 30) list.scrollTop -= 12
    if (ev.clientY > edge.bottom - 30) list.scrollTop += 12
    const gap = all.filter((t) => {
      const r = t.getBoundingClientRect()
      return ev.clientY > r.top + r.height / 2
    }).length
    to = gap > from ? gap - 1 : gap
    bar.style.top = `${gap < all.length ? all[gap].offsetTop - 7 : all[gap - 1].offsetTop + all[gap - 1].offsetHeight + 4}px`
  }
  const stop = () => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', stop)
    removeEventListener('pointercancel', stop)
    el.classList.remove('dragging')
    if (bar) {
      bar.remove()
      moveSlide(from, to)
    }
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', stop)
  addEventListener('pointercancel', stop)
})

list.addEventListener('keydown', (e) => {
  const i = store.current
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const to = i + (e.key === 'ArrowDown' ? 1 : -1)
    if (e.ctrlKey) moveSlide(i, to)
    else store.select(to)
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    deleteSlide()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    insertSlide('# \n\n- ')
  }
})
