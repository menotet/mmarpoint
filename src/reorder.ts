// Drag handles that reorder blocks and list items, or move them to another slide.
import * as canvas from './canvas'
import { canDrop, moveBlock, moveItem, moveToSlide, renumber, replaceSlide, sectionEnd, slideSource, type Block } from './deck'
import { settings } from './settings'
import { store } from './store'
import { h } from './ui'

type Range = [number, number]
interface Movable {
  el: HTMLElement
  range: Range
  /** Everything that moves along, for display. */
  els: Element[]
  /** Heading level of a block, or nesting depth of an item. */
  level: number
}
interface Drop {
  apply: (text: string, source: Range) => string
  /** Screen position of the indicator. */
  x: number
  y: number
  w: number
}

const board = document.getElementById('board')!
const viewport = document.getElementById('viewport')!
const layer = board.appendChild(h('div', { id: 'grips' }))
let active = false
let hovered: Element | null = null

export function hide() {
  if (active) return
  layer.replaceChildren()
  hovered = null
}

const slide = () => store.fresh().slides[store.current]

const blockEl = (i: number) => {
  const root = canvas.content()
  let el: Element | null = root.querySelector(`[data-mm-b="${i}"]`)
  while (el && el.parentElement !== root && !el.parentElement?.classList.contains('mm-object')) el = el.parentElement
  return el as HTMLElement | null
}

/** The top-level block containing an element; a heading brings its section. */
function blockOf(over: Element): Movable | null {
  const { blocks } = slide()
  // Innermost first: a box may sit between blocks of the text around it.
  const i = blocks.findLastIndex((_, n) => blockEl(n)?.contains(over))
  if (i < 0) return null
  const end = sectionEnd(blocks, i)
  const els = blocks.slice(i, end + 1).map((_, n) => blockEl(i + n)).filter((e) => !!e) as HTMLElement[]
  return { el: els[0], els, range: [blocks[i].from, blocks[end].to], level: blocks[i].level }
}

const depthOf = (li: Element) => {
  let n = 0
  for (let p = li.parentElement?.closest('li'); p; p = p.parentElement?.closest('li')) n++
  return n
}

function itemOf(el: Element): Movable | null {
  const li = el.closest<HTMLElement>('li[data-mm-i]')
  const range = li && slide().items[+li.dataset.mmI!]
  return li && range ? { el: li, els: [li], range, level: depthOf(li) } : null
}

/** The first line of an item, without its children. */
const rowOf = (li: Element) => (li.querySelector('[data-mm-e]') ?? li).getBoundingClientRect()

function blockDrops(source: Movable, x: number, y: number): Drop[] {
  const inside = (r: DOMRect) => x >= r.left && x <= r.right && y >= r.top - 10 && y <= r.bottom + 10
  const boxes = [...canvas.content().querySelectorAll<HTMLElement>('div.mm-object')]
  const box = boxes.filter((b) => inside(b.getBoundingClientRect())).at(-1) ?? null
  const near = slide().blocks
    .map((block, i) => ({ block, el: blockEl(i) }))
    .filter(({ el }) => el && el.closest('.mm-object') === box) as { block: Block; el: HTMLElement }[]
  const to = (at: number) => (text: string, range: Range) => moveBlock(text, range, at)
  if (box && !near.length) {
    // An emptied box: content goes inside it.
    const cls = [...box.classList].find((c) => /^mp\d+$/.test(c))
    const open = new RegExp(`^<div class="${cls}[ "][^>]*>`, 'm').exec(store.slideText)
    const r = box.getBoundingClientRect()
    if (!open) return []
    return [{ apply: to(store.slideBase + open.index + open[0].length), x: r.left, y: r.top + r.height / 2, w: r.width }]
  }
  const group = near.map((n) => n.block)
  const drops: Drop[] = []
  for (let gap = 0; gap <= near.length; gap++) {
    const above = near[gap - 1]
    const below = near[gap]
    const at = below ? below.block.from : above.block.to
    const stays = at >= source.range[0] && at <= source.range[1]
    if (!stays && !canDrop(group, gap, source.level)) continue
    const r = (below ?? above).el.getBoundingClientRect()
    const top = above?.el.getBoundingClientRect().bottom
    const y = !below ? r.bottom + 4 : top === undefined ? r.top - 4 : (top + r.top) / 2
    drops.push({ apply: to(at), x: r.left, y, w: r.width })
  }
  return drops
}

/** Places at the same nesting depth, so the outline keeps its levels. */
function itemDrops(source: Movable): Drop[] {
  const drops: Drop[] = []
  for (const li of canvas.content().querySelectorAll<HTMLElement>('li[data-mm-i]')) {
    if (li !== source.el && source.el.contains(li)) continue
    const target = itemOf(li)!
    const r = li.getBoundingClientRect()
    const add = (side: Parameters<typeof moveItem>[3], x: number, y: number) =>
      drops.push({ apply: (text, range) => moveItem(text, range, target.range, side), x, y, w: r.right - x })
    if (target.level === source.level) {
      add('before', r.left, rowOf(li).top)
      // Between siblings, "before the next" is enough.
      if (!li.nextElementSibling) add('after', r.left, r.bottom)
    } else if (target.level === source.level - 1 && !li.querySelector('ul, ol')) add('child', r.left + 28, r.bottom)
  }
  return drops
}

function pick(drops: Drop[], x: number, y: number): Drop | null {
  let best: Drop | null = null
  let score = Infinity
  for (const d of drops) {
    // The horizontal position picks between columns.
    const outside = x < d.x ? d.x - x : x > d.x + d.w ? x - d.x - d.w : 0
    const s = Math.abs(y - d.y) + outside * 0.6
    if (s < score) [best, score] = [d, s]
  }
  return best
}

function start(e: PointerEvent, source: Movable, isItem: boolean) {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  canvas.selectObject(null)
  const deck = store.fresh()
  const from = store.current
  const thumbs = [...document.querySelectorAll<HTMLElement>('.thumb')]
  let drop: Drop | null = null
  let target = -1
  let ghost: HTMLElement | null = null
  const line = h('div', { className: 'dropline', hidden: true })

  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
      active = true
      layer.replaceChildren(line)
      ghost = document.body.appendChild(h('div', { id: 'ghost' }, source.el.textContent?.trim().split('\n')[0] || '項目'))
      source.els.forEach((el) => el.classList.add('mm-moving'))
      document.body.classList.add('reordering')
    }
    ghost.style.left = `${ev.clientX + 14}px`
    ghost.style.top = `${ev.clientY + 10}px`
    const over = document.elementFromPoint(ev.clientX, ev.clientY)
    target = thumbs.indexOf(over?.closest('.thumb') as HTMLElement)
    if (target === from || (target >= 0 && moveToSlide(deck, from, source.range, isItem, target) === deck.text)) target = -1
    thumbs.forEach((t, i) => t.classList.toggle('drop-in', i === target))
    drop = over && viewport.contains(over) ? pick(isItem ? itemDrops(source) : blockDrops(source, ev.clientX, ev.clientY), ev.clientX, ev.clientY) : null
    line.hidden = !drop
    if (drop) {
      const b = board.getBoundingClientRect()
      Object.assign(line.style, { left: `${drop.x - b.x}px`, top: `${drop.y - b.y}px`, width: `${drop.w}px` })
    }
  }
  const end = () => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', commit)
    removeEventListener('pointercancel', end)
    removeEventListener('keydown', cancel, true)
    ghost?.remove()
    source.els.forEach((el) => el.classList.remove('mm-moving'))
    document.body.classList.remove('reordering')
    thumbs.forEach((t) => t.classList.remove('drop-in'))
    active = false
    hide()
  }
  const cancel = (ev: KeyboardEvent) => {
    // Keys during a drag must not edit the deck underneath it.
    ev.preventDefault()
    ev.stopImmediatePropagation()
    if (ev.key === 'Escape') end()
  }
  const commit = () => {
    const moved = !!ghost
    end()
    if (!moved) return
    let next = deck.text
    if (target >= 0) next = moveToSlide(deck, from, source.range, isItem, target)
    else if (drop) {
      next = drop.apply(deck.text, source.range)
      if (isItem && next !== deck.text) {
        const after = { ...deck, text: next, slides: deck.slides.with(from, { ...deck.slides[from], to: deck.slides[from].to + next.length - deck.text.length }) }
        next = replaceSlide(after, from, renumber(slideSource(after, from)))
      }
    }
    store.change(next)
    store.fresh()
    canvas.render(true)
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', commit)
  addEventListener('pointercancel', end)
  addEventListener('keydown', cancel, true)
}

const TITLES = { item: 'ドラッグで項目を並べ替え', block: 'ドラッグでブロックを並べ替え', free: 'ドラッグで好きな位置へ移動(ほかの内容は動きません)' }

function grip(source: Movable, kind: 'item' | 'block' | 'free', x: number, y: number) {
  const b = board.getBoundingClientRect()
  const g = h('div', { className: 'grip', title: kind === 'block' && source.level ? 'ドラッグで見出しと配下の内容を並べ替え' : TITLES[kind] }, kind === 'free' ? '✥' : '⠿')
  g.dataset.kind = kind
  g.style.left = `${x - b.x}px`
  g.style.top = `${y - b.y}px`
  g.addEventListener('pointerdown', (e) => {
    if (kind !== 'free') return start(e, source, kind === 'item')
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const block = slide().blocks[+source.el.dataset.mmB!] ?? slide().blocks[+(source.el.querySelector<HTMLElement>('[data-mm-b]')?.dataset.mmB ?? -1)]
    // The block alone: its place in the outline does not change.
    if (block) canvas.dragOut(e, source.el, [block.from, block.to])
  })
  g.addEventListener('mousedown', (e) => e.preventDefault())
  g.addEventListener('dblclick', (e) => e.stopPropagation())
  layer.append(g)
}

viewport.addEventListener('pointermove', (e) => {
  if (!settings.grips || active || e.buttons || canvas.busy()) return
  const over = e.target as Element
  if (layer.contains(over) || !canvas.content()?.contains(over)) return // stay reachable across the gap
  const block = blockOf(over)
  // Go by the row at this height: the way to a handle crosses the list's
  // padding and, for nested items, their parent.
  const rows = block ? [...block.el.querySelectorAll('li[data-mm-i]')] : []
  const distance = (li: Element) => {
    const r = rowOf(li)
    return Math.max(r.top - e.clientY, e.clientY - r.bottom, 0)
  }
  const row = rows.length ? rows.reduce((a, b) => (distance(b) < distance(a) ? b : a)) : null
  const item = row && itemOf(row)
  const key = item?.el ?? block?.el ?? null
  if (!key || key === hovered) return
  hide()
  hovered = key
  if (block) {
    const r = block.el.getBoundingClientRect()
    const y = r.top + Math.min(r.height, 40) / 2 - 11
    grip(block, 'block', r.left - 22, y)
    // The only content of a loose box: drag the box itself.
    const box = block.el.closest('.mm-object')
    if (!box || box.classList.contains('mm-locked') || box.querySelectorAll('[data-mm-b]').length > 1) grip(block, 'free', r.left - 40, y)
  }
  if (item) {
    const at = rowOf(item.el)
    // Left of the bullet, but clear of the block handle.
    const left = Math.max(item.el.getBoundingClientRect().left - 38, block ? block.el.getBoundingClientRect().left - 4 : -Infinity)
    grip(item, 'item', left, at.top + at.height / 2 - 11)
  }
})
viewport.addEventListener('pointerleave', hide)
