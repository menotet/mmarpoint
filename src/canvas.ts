// The slide canvas: inline text editing and free-positioned objects.
import { arrange, bounds, type Arrangement, type Box } from './arrange'
import { addObject, displayMath, findMath, insertFlow, cutBlock, spliceMath, getObjects, getRules, objectContent, removeObject, replaceSlide, setMarker, setRule, slideSource, editTable, detach, reattach, setLocked, setImage, reorderObject, type Deck, type EditKind, type Style } from './deck'
import { toMarkdown, toPlain, toggleMark } from './inline'
import { settings } from './settings'
import { renderer, store } from './store'

const canvas = document.getElementById('canvas')!
const overlay = document.getElementById('overlay')!
const board = document.getElementById('board')!
const viewport = document.getElementById('viewport')!

interface Session {
  el: HTMLElement
  from: number
  to: number
  kind: EditKind
  raw: boolean
  /** Text that must precede/follow the edited text, e.g. ` ` after `#`, or ` <!-- fit -->`. */
  lead: string
  trail: string
  block: [number, number]
  /** For a paragraph that is not in the source yet: what to restore if it stays empty. */
  placeholder?: { from: number; text: string }
}

let session: Session | null = null
/** Classes of the selected objects. `selected`, the last one, stands for them in the ribbon. */
let picked: string[] = []
let selected: string | null = null
const pick = (list: string[]) => {
  picked = list
  selected = list.at(-1) ?? null
}
let dragging = false
let shown = ''
let clipboard: { style: Style; content: ReturnType<typeof objectContent> }[] = []

/** Whether a pointer interaction owns the canvas. */
export const busy = () => !!session || dragging

let composing = false
addEventListener('compositionstart', () => (composing = true), true)
addEventListener('compositionend', () => (composing = false), true)
/** Whether the text must not change underneath the user right now. */
export const locked = () => dragging || composing || document.body.classList.contains('reordering') || !!document.querySelector('dialog[open]')

/** End the open text edit if a change reaches into it. */
export function yieldTo(changes: { from: number; to: number }[]) {
  const s = session
  if (s && changes.some((c) => c.from <= s.to && c.to >= s.from)) finish()
  outdated = true
}

/** The rest of the slide changed while a text on it is being edited. */
let outdated = false

/**
 * Update everything around the text being edited. That element and its parents
 * must stay in the document, or the caret and an open IME would be lost.
 * Returns false if the text now sits in a different structure.
 */
function patchAround(s: Session, root: DocumentFragment): boolean {
  const i = store.deck.slides[store.current].edits.findIndex((e) => e.from <= s.from && e.to >= s.to)
  const target = i < 0 ? null : root.querySelector(`[data-mm-e="${i}"]`)
  // A paragraph that is still empty is not in the source; the slide is redrawn when it ends.
  if (!target) return s.from === s.to
  const pairs: [Element, Element][] = []
  let live: Element | null = s.el
  let next: Element | null = target
  while (live && next && live !== canvas) {
    if (live.tagName !== next.tagName) return false
    pairs.push([live, next])
    live = live.parentElement
    next = next.parentElement
  }
  if (live !== canvas || next) return false
  s.el.dataset.mmE = String(i)
  for (const [a, b] of pairs) {
    if (a !== s.el) {
      for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name)
      for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value)
    }
    const siblings = b.parentNode ? [...b.parentNode.childNodes] : [b]
    const at = siblings.indexOf(b)
    for (const n of [...a.parentNode!.childNodes]) if (n !== a) n.remove()
    a.before(...siblings.slice(0, at))
    a.after(...siblings.slice(at + 1))
  }
  return true
}

/** Refreshes ribbon state after a selection change. */
export const hooks = { changed: () => {} }

export const state = {
  get session() {
    return session
  },
  get selected() {
    return selected
  },
  get count() {
    return picked.length
  },
}

// ---- Rendering ----------------------------------------------------------

export function layout() {
  const { width, height } = store.deck
  const scale = Math.max(0.05, Math.min((viewport.clientWidth - 56) / width, (viewport.clientHeight - 48) / height))
  board.style.width = `${width * scale}px`
  board.style.height = `${height * scale}px`
  drawSelection()
}
new ResizeObserver(() => store.deck && layout()).observe(viewport)

export function render(force = false) {
  const slide = store.deck.slides[store.current]
  const html = slide.html
  if (session || dragging) {
    // Keep the live DOM, but follow scope attributes: Marp renames the scope
    // whenever the slide's scoped style changes.
    const next = document.createElement('template')
    next.innerHTML = html
    const fresh = next.content.querySelectorAll('section')
    canvas.querySelectorAll('section').forEach((s, i) => {
      if (!fresh[i]) return
      for (const a of [...s.attributes]) if (!fresh[i].hasAttribute(a.name)) s.removeAttribute(a.name)
      for (const a of fresh[i].attributes) s.setAttribute(a.name, a.value)
    })
    shown = ''
    if (outdated && session) {
      outdated = false
      if (!patchAround(session, next.content)) return finish() // renders again
      markObjects()
    }
  } else if (force || html !== shown) {
    canvas.innerHTML = html
    shown = html
  }
  if (!session && !dragging) {
    outdated = false
    markObjects()
    if (!picked.every(objectEl)) pick(picked.filter(objectEl))
  }
  layout()
  markCode()
}

function markObjects() {
  for (const o of getObjects(store.slideText)) objectEl(o.cls)?.classList.add('mm-object', ...(o.locked ? ['mm-locked'] : []))
}

function markCode() {
  let active: [number, number] | null = null
  if (session) active = [session.from, session.to]
  else if (selected) {
    const o = getObjects(store.slideText).find((x) => x.cls === selected)
    if (o) active = [store.slideBase + o.from, store.slideBase + o.to]
  }
  store.mark(active)
}

export const content = () => canvas.querySelector<HTMLElement>('section:not([data-marpit-advanced-background="background"],[data-marpit-advanced-background="pseudo"])')!
const objectEl = (cls: string) => content()?.querySelector<HTMLElement>(`.${CSS.escape(cls)}`) ?? null
const scaleOf = () => board.clientWidth / store.deck.width

/** Element box in slide pixels, relative to the slide content area. */
function boxOf(el: Element): Box {
  const s = content().getBoundingClientRect()
  const r = el.getBoundingClientRect()
  const k = scaleOf()
  return { x: (r.x - s.x) / k, y: (r.y - s.y) / k, w: r.width / k, h: r.height / k }
}

/** Where an object's left/top count from: the box it is in, or the slide. */
function originOf(el: Element): { x: number; y: number } {
  const parent = el.parentElement?.closest('.mm-object')
  if (!parent) return { x: 0, y: 0 }
  const b = boxOf(parent)
  return { x: b.x + parent.clientLeft, y: b.y + parent.clientTop }
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

function drawSelection(guides: { x?: number; y?: number } = {}) {
  overlay.replaceChildren()
  if (session) return
  const els = picked.map(objectEl).filter((e) => !!e)
  const k = scaleOf()
  if (!els.length) return
  const s = content().getBoundingClientRect()
  const b = board.getBoundingClientRect()
  for (const el of els) {
    const r = el.getBoundingClientRect()
    const box = overlay.appendChild(document.createElement('div'))
    box.className = 'selbox'
    Object.assign(box.style, { left: `${r.x - b.x}px`, top: `${r.y - b.y}px`, width: `${r.width}px`, height: `${r.height}px` })
    if (els.length > 1) continue // moved together, but resized one by one
    // On small objects a full set would cover the content.
    const small = r.height < 40 || r.width < 40
    const handles = !small ? HANDLES : el.tagName === 'IMG' ? ['se'] : r.height < 40 ? ['w', 'e'] : ['n', 's']
    for (const h of handles) {
      const d = box.appendChild(document.createElement('div'))
      d.className = 'handle'
      d.dataset.h = h
      d.style.left = h.includes('w') ? '0' : h.includes('e') ? '100%' : '50%'
      d.style.top = h.includes('n') ? '0' : h.includes('s') ? '100%' : '50%'
      d.style.cursor = `${h}-resize`
    }
  }
  const line = (style: Partial<CSSStyleDeclaration>) => {
    const g = overlay.appendChild(document.createElement('div'))
    g.className = 'guide'
    Object.assign(g.style, style)
  }
  if (guides.x !== undefined) line({ left: `${s.x - b.x + guides.x * k}px`, top: '0', width: '1px', height: '100%' })
  if (guides.y !== undefined) line({ top: `${s.y - b.y + guides.y * k}px`, left: '0', height: '1px', width: '100%' })
}

export function selectObject(cls: string | null) {
  select(cls ? [cls] : [])
}

function select(list: string[]) {
  finish()
  pick(list)
  if (list.length) viewport.focus()
  drawSelection()
  markCode()
  hooks.changed()
}

// ---- Text editing -------------------------------------------------------

const COMMENTS = /<!--[\s\S]*?-->/g

function begin(el: HTMLElement) {
  const e = store.fresh().slides[store.current].edits[+el.dataset.mmE!]
  if (!e) return
  pick([])
  const source = store.text.slice(e.from, e.to)
  const empty = el.hasAttribute('data-mm-empty')
  // Edit formatted text only if it can be written back without loss; otherwise edit its source.
  const raw = e.kind === 'code' || (!empty && !renderer.sameInline(source, toMarkdown(el.childNodes, e.kind)))
  const comments = raw ? [] : (source.match(COMMENTS) ?? [])
  const before = store.text[e.from - 1]
  session = {
    el, from: e.from, to: e.to, kind: e.kind, raw, block: e.block,
    lead: e.from === e.to && before && /[^\s|]/.test(before) ? ' ' : '',
    trail: comments.map((c) => ` ${c}`).join(''),
  }
  open(session, empty, source)
}

function open(s: Session, empty: boolean, source = '') {
  s.el.removeAttribute('data-mm-empty')
  if (s.raw) {
    s.el.textContent = source
    s.el.dataset.mmRaw = ''
  } else if (empty) s.el.innerHTML = '<br>'
  s.el.contentEditable = s.raw ? 'plaintext-only' : 'true'
  s.el.querySelectorAll<HTMLElement>('[data-mm-tex]').forEach((m) => m.setAttribute('contenteditable', 'false'))
  s.el.spellcheck = false
  s.el.focus({ preventScroll: true })
  drawSelection()
  markCode()
  hooks.changed()
}

/** Prefix for continuation lines: keeps `>` and turns list markers into indentation. */
function continuation(from: number) {
  const text = store.text
  return text.slice(text.lastIndexOf('\n', from - 1) + 1, from).replace(/[^>\t ]/g, ' ')
}

function encode(s: Session, nodes: Iterable<Node>): string {
  const list = [...nodes]
  if (!s.raw) return toMarkdown(list, s.kind)
  const plain = list.map(toPlain).join('')
  if (s.kind === 'code') return plain.replace(/\n$/, '')
  if (s.kind === 'heading' || s.kind === 'cell') return plain.replace(/\n/g, ' ').trim()
  return plain.trim().replace(/\n\s*\n/g, '\n')
}

const indentLines = (s: Session, md: string) => (s.kind === 'code' ? md : md.split('\n').join(`\n${continuation(s.from)}`))

/** Write the edited text to the source. Runs on every input event. */
function sync() {
  if (!session) return
  const s = session
  const md = indentLines(s, encode(s, s.el.childNodes))
  const insert = md || s.trail ? s.lead + md + s.trail : ''
  const text = store.text
  store.change(text.slice(0, s.from) + insert + text.slice(s.to), { own: true })
  s.to = s.from + insert.length
  s.block[1] = Math.max(s.block[1], s.to)
}

export function finish() {
  if (!session) return
  const s = session
  session = null
  s.el.removeAttribute('contenteditable')
  if (s.placeholder && s.from === s.to) {
    const { from, text } = s.placeholder
    const doc = store.text
    store.change(doc.slice(0, from) + text + doc.slice(s.to), { join: true })
  }
  getSelection()?.removeAllRanges()
  store.fresh()
  render(true)
  hooks.changed()
}

store.onForeignChange = (changes) => {
  if (!session) return
  session.from = changes.mapPos(session.from, 1)
  session.to = Math.max(session.from, changes.mapPos(session.to, -1))
  session.block = [changes.mapPos(session.block[0], 1), changes.mapPos(session.block[1], -1)]
  if (session.placeholder) session.placeholder.from = changes.mapPos(session.placeholder.from, -1)
}

function caret(el: HTMLElement, atEnd: boolean) {
  const r = document.createRange()
  r.selectNodeContents(el)
  r.collapse(!atEnd)
  const sel = getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
}

/** Edit the text whose source contains `offset`. */
function focusAt(offset: number, atEnd = false): boolean {
  const { edits } = store.fresh().slides[store.current]
  const i = edits.findIndex((e) => offset >= e.from && offset <= e.to)
  const el = i < 0 ? null : canvas.querySelector<HTMLElement>(`[data-mm-e="${i}"]`)
  if (!el) return false
  begin(el)
  caret(el, atEnd)
  return true
}

export function focusFirst() {
  const e = store.fresh().slides[store.current].edits[0]
  if (e) focusAt(e.from, true)
}

/** Start a paragraph at `from`; it only enters the Markdown once something is typed. */
function beginParagraph(place: (p: HTMLElement) => void, from: number, placeholder?: Session['placeholder']) {
  const el = document.createElement('p')
  place(el)
  pick([])
  session = { el, from, to: from, kind: 'p', raw: false, lead: '', trail: '', block: [from, from], placeholder }
  open(session, true)
  caret(el, false)
}

function splitAtCaret(s: Session): [string, string] {
  const sel = getSelection()!.getRangeAt(0)
  sel.deleteContents()
  const part = (start: boolean) => {
    const r = document.createRange()
    r.selectNodeContents(s.el)
    if (start) r.setEnd(sel.startContainer, sel.startOffset)
    else r.setStart(sel.startContainer, sel.startOffset)
    return encode(s, r.cloneContents().childNodes)
  }
  return [part(true), part(false)]
}

const lineOf = (text: string, pos: number): [number, number] => {
  const end = text.indexOf('\n', pos)
  return [text.lastIndexOf('\n', pos - 1) + 1, end < 0 ? text.length : end]
}

const LIST = /^([ \t]*(?:>[ \t]*)*)([-*+]|\d+[.)])([ \t]*)/

function enter() {
  const s = session!
  const text = store.text
  const [ls, le] = lineOf(text, s.from)
  const item = s.kind === 'li' && LIST.exec(text.slice(ls, le))
  if (item) {
    if (!encode(s, s.el.childNodes)) {
      if (/^[ \t]+$/.test(item[1])) return shiftItem(-1)
      // Enter on an empty item leaves the list.
      const list = s.el.closest('section > :is(ul,ol), .mm-object > :is(ul,ol)') as HTMLElement | null
      const li = s.el.closest('li')
      if (list && li && !li.nextElementSibling) {
        session = null
        const head = text.slice(0, ls).replace(/\n+$/, '')
        store.change(`${head}\n\n${text.slice(le)}`)
        li.remove()
        beginParagraph((p) => list.after(p), head.length + 2, { from: head.length, text: '' })
      }
      return
    }
    const [a, b] = splitAtCaret(s)
    const marker = /^\d/.test(item[2]) ? item[2].replace(/\d+/, (n) => String(+n + 1)) : item[2]
    const head = text.slice(0, s.from) + s.lead + indentLines(s, a) + s.trail + `\n${item[1]}${marker} `
    session = null
    store.change(head + b + text.slice(s.to))
    store.fresh()
    render(true)
    focusAt(head.length)
    return
  }
  const [a, b] = splitAtCaret(s)
  const quote = s.kind === 'p' ? continuation(s.from) : ''
  const head = text.slice(0, s.from) + s.lead + indentLines(s, a) + s.trail
  const gap = `\n${quote.trimEnd()}\n${quote}`
  const el = s.el
  session = null
  if (b) {
    store.change(head + gap + b + text.slice(s.to))
    store.fresh()
    render(true)
    focusAt(head.length + gap.length)
  } else {
    store.change(head + gap + text.slice(s.to))
    el.removeAttribute('contenteditable')
    beginParagraph((p) => el.after(p), head.length + gap.length, { from: head.length, text: '' })
  }
}

/** Indent (1) or outdent (-1) the list item being edited, with its children. */
export function shiftItem(dir: 1 | -1) {
  const s = session
  if (!s || s.kind !== 'li') return
  const text = store.text
  const [ls, le] = lineOf(text, s.from)
  const m = LIST.exec(text.slice(ls, le))
  if (!m || m[1].includes('>')) return
  const indent = m[1].length
  const lines = text.slice(ls).split('\n')
  let n = 1
  while (n < lines.length && lines[n].trim() && /^[ \t]*/.exec(lines[n])![0].length > indent) n++
  let step = 0
  if (dir > 0) {
    const prev = text.slice(0, ls).split('\n').slice(0, -1).reverse().find((l) => l.trim())
    const pm = prev && LIST.exec(prev)
    if (!pm || pm[1].length < indent) return
    step = /^\d/.test(pm[2]) ? pm[2].length + 1 : 2
  } else {
    if (!indent) return
    const parent = text.slice(0, ls).split('\n').reverse().map((l) => LIST.exec(l)).find((p) => p && p[1].length < indent)
    step = (parent ? parent[1].length : 0) - indent
  }
  const moved = lines.slice(0, n).map((l) => (step > 0 ? ' '.repeat(step) + l : l.slice(Math.min(-step, /^[ \t]*/.exec(l)![0].length))))
  const offset = s.from + step
  finish()
  store.change(text.slice(0, ls) + [...moved, ...lines.slice(n)].join('\n'))
  store.fresh()
  render(true)
  focusAt(offset, true)
}

/** Backspace in an empty block removes the block. */
function removeEmptyBlock(): boolean {
  const s = session!
  if (s.kind === 'cell' || s.kind === 'code' || encode(s, s.el.childNodes)) return false
  const { edits } = store.fresh().slides[store.current]
  const prev = edits.filter((e) => e.from < s.from).at(-1)
  if (s.placeholder) finish()
  else {
    const [ls, le] = lineOf(store.text, s.from)
    session = null
    const text = store.text
    store.change(text.slice(0, Math.max(0, ls - 1)) + text.slice(le))
    store.fresh()
    render(true)
  }
  if (prev) focusAt(prev.from, true)
  hooks.changed()
  return true
}

function nextCell(dir: 1 | -1) {
  const s = session!
  const { edits } = store.fresh().slides[store.current]
  const i = edits.findIndex((e) => e.from === s.from && e.kind === 'cell')
  const next = edits[i + dir]
  if (next?.kind === 'cell' && next.block[0] === edits[i].block[0]) {
    finish()
    focusAt(next.from, true)
  } else if (dir > 0) {
    table('row')
  }
}

export function table(op: Parameters<typeof editTable>[3]) {
  const s = session
  if (!s || s.kind !== 'cell') return
  const deck = store.fresh()
  const e = deck.slides[store.current].edits.find((x) => x.from === s.from)
  if (!e) return
  const [a, b] = e.block
  const line = deck.text.slice(a, s.from).split('\n').length - 1
  const row = deck.slides[store.current].edits.filter((x) => x.kind === 'cell' && lineOf(deck.text, x.from)[0] === lineOf(deck.text, s.from)[0])
  const cell = row.findIndex((x) => x.from === s.from)
  finish()
  store.change(deck.text.slice(0, a) + editTable(deck.text.slice(a, b), line, cell, op) + deck.text.slice(b))
  const cells = store.fresh().slides[store.current].edits.filter((x) => x.kind === 'cell' && x.block[0] === a)
  const cols = row.length + (op === 'col' ? 1 : op === 'delcol' && row.length > 1 ? -1 : 0)
  const rowIndex = (line > 1 ? line - 1 : 0) + (op === 'row' ? 1 : 0)
  const target = cells[Math.min(cells.length - 1, rowIndex * cols + Math.min(op === 'row' ? 0 : cell + (op === 'col' ? 1 : 0), cols - 1))]
  if (target) focusAt(target.from, true)
}

canvas.addEventListener('input', sync)
canvas.addEventListener('keydown', (e) => {
  if (!session || e.isComposing || e.keyCode === 229) return // IME confirmation is not Enter
  const s = session
  if (e.key === 'Enter' && s.kind !== 'code') {
    e.preventDefault()
    if (e.shiftKey || s.kind === 'cell') document.execCommand('insertLineBreak')
    else enter()
  } else if (e.key === 'Tab') {
    e.preventDefault()
    if (s.kind === 'cell') nextCell(e.shiftKey ? -1 : 1)
    else if (s.kind === 'li') shiftItem(e.shiftKey ? -1 : 1)
    else if (s.kind === 'code') document.execCommand('insertText', false, '  ')
  } else if (e.key === 'Backspace' && removeEmptyBlock()) e.preventDefault()
  else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    const cls = getObjects(store.slideText).find((o) => objectEl(o.cls)?.contains(s.el))?.cls ?? null
    selectObject(cls)
  }
})
canvas.addEventListener('paste', (e) => {
  if (!session || e.clipboardData?.files.length) return
  e.preventDefault()
  const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  if (session.kind === 'code') return void document.execCommand('insertText', false, text)
  text.split(/\n+/).forEach((l, i) => {
    if (i) document.execCommand('insertLineBreak')
    if (l) document.execCommand('insertText', false, l)
  })
})
canvas.addEventListener('dragstart', (e) => e.preventDefault())
canvas.addEventListener('drop', (e) => e.preventDefault())

// ---- Formulas ------------------------------------------------------------

export interface MathTarget {
  tex: string
  /** Inline in a sentence, as opposed to on its own line. */
  inline: boolean
  /** Whether both forms are possible here. */
  choice: boolean
  isNew: boolean
  /** Write the result; empty TeX removes the formula. */
  apply: (tex: string, inline: boolean) => void
}

const commit = (next: string) => {
  store.change(next)
  store.fresh()
  render(true)
  hooks.changed()
}

/** Where a new formula goes: at the caret, or as a block of its own. */
export function newMath(): MathTarget {
  const s = session
  const sel = getSelection()
  if (!s || s.kind === 'code' || !sel?.rangeCount || !s.el.contains(sel.anchorNode)) {
    finish()
    return { tex: '', inline: false, choice: false, isNew: true, apply: (tex) => tex.trim() && store.editSlide((src) => insertFlow(src, displayMath(tex))) }
  }
  // Find the caret in the Markdown by serialising with a marker in its place.
  const range = sel.getRangeAt(0)
  range.collapse(false)
  const atom = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest('[data-mm-tex]')
  if (atom) range.setStartAfter(atom)
  const marker = document.createTextNode('\ue010')
  range.insertNode(marker)
  const md = indentLines(s, encode(s, s.el.childNodes))
  marker.remove()
  const [before, after] = md.split('\ue010')
  const { from, to, lead, trail, kind } = s
  const e = store.fresh().slides[store.current].edits.find((x) => x.from === from)
  const end = e?.block[1] ?? to
  finish()
  const empty = !before.trim() && !after.trim()
  return {
    tex: '', inline: true, isNew: true,
    choice: kind === 'p' || kind === 'heading',
    apply: (tex, inline) => {
      if (!tex.trim()) return
      const text = store.text
      if (inline) return commit(text.slice(0, from) + lead + spliceMath(before, tex, after) + trail + text.slice(Math.min(to, text.length)))
      if (empty) return store.editSlide((src) => insertFlow(src, displayMath(tex)))
      commit(`${text.slice(0, end)}\n\n${displayMath(tex)}${text.slice(end).replace(/^\n(?=\S)/, '\n\n')}`)
    },
  }
}

/** The formula shown by an element, for editing in place. */
function mathAt(el: HTMLElement): MathTarget | null {
  const tex = el.dataset.mmTex!
  if (el.dataset.mmB !== undefined) {
    const b = store.fresh().slides[store.current].blocks[+el.dataset.mmB]
    return b ? {
      tex, inline: false, choice: false, isNew: false,
      apply: (next) => commit(next.trim() ? store.text.slice(0, b.from) + displayMath(next) + store.text.slice(b.to) : cutBlock(store.text, [b.from, b.to])),
    } : null
  }
  const host = el.closest<HTMLElement>('[data-mm-e]') ?? session?.el
  if (!host) return null
  const all = [...host.querySelectorAll<HTMLElement>('[data-mm-tex]')].map((m) => m.dataset.mmTex!)
  const index = [...host.querySelectorAll('[data-mm-tex]')].indexOf(el)
  const live = session?.el === host ? session.from : null
  finish()
  const { edits } = store.fresh().slides[store.current]
  const e = live === null ? edits[+host.dataset.mmE!] : edits.find((x) => x.from === live)
  const at = e && findMath(store.text.slice(e.from, e.to), all.slice(0, index + 1))
  if (!e || !at) return null
  const [a, b] = [e.from + at[0], e.from + at[1]]
  return {
    tex, inline: true, choice: false, isNew: false,
    apply: (next) => commit(spliceMath(store.text.slice(0, a), next, store.text.slice(b))),
  }
}

/** Opens the formula editor; set by the app. */
export const mathEditor = { open: (_: MathTarget) => {} }

function openMath(target: Element | null): boolean {
  const el = target?.closest<HTMLElement>('[data-mm-tex]')
  if (!el || !canvas.contains(el) || session?.raw) return false
  const found = mathAt(el)
  if (found) mathEditor.open(found)
  return !!found
}

// ---- Formatting ---------------------------------------------------------

const TAGS: Record<string, string> = { bold: 'strong,b', italic: 'em,i', strike: 's,del,strike', underline: 'u', mark: 'mark', code: 'code' }
const MAKE: Record<string, string> = { bold: 'strong', italic: 'em', strike: 's', underline: 'u', mark: 'mark', code: 'code' }

export function format(name: string) {
  if (!session || session.raw) return
  toggleMark(session.el, (e) => e.matches(TAGS[name]), () => document.createElement(MAKE[name]))
  sync()
}

/** Text colour or size: a class plus a rule in the slide's scoped style. */
export function textStyle(prefix: 'fg' | 'fs', value: string) {
  const css: Style = prefix === 'fg' ? { color: value } : { 'font-size': value }
  if (!session) {
    if (selected) patchObject(css)
    return
  }
  if (session.raw) return
  const cls = value && `${prefix}-${value.replace(/[^\w]/g, '')}`
  toggleMark(session.el, (e) => e.tagName === 'SPAN' && e.className.startsWith(`${prefix}-`), cls ? () => Object.assign(document.createElement('span'), { className: cls }) : null)
  sync()
  if (cls && !getRules(store.slideText)[cls]) {
    store.editSlide((s) => setRule(s, cls, css))
    store.fresh()
  }
}

export function blockType(marker: string) {
  const s = session
  if (!s || s.kind === 'cell' || s.kind === 'code') return
  const text = store.text
  const [ls, le] = lineOf(text, s.from)
  const next = setMarker(text.slice(ls, le), marker)
  const offset = ls + next.length - (le - s.from)
  const placeholder = !!s.placeholder && s.from === s.to
  session = null
  // Headings and paragraphs must not run into neighbouring list items.
  const isList = /^(?:[-*+]|\d)/.test(marker)
  const before = text.slice(0, ls)
  const after = text.slice(le)
  const padA = !isList && /[^\n]\n$/.test(before) ? '\n' : ''
  const padB = !isList && /^\n[^\n]/.test(after) ? '\n' : ''
  store.change(before + padA + next + padB + after, { join: placeholder })
  store.fresh()
  render(true)
  if (!focusAt(offset + padA.length, true)) hooks.changed()
}

// ---- Objects ------------------------------------------------------------

const px = (n: number) => `${Math.round(n)}px`

export function insertObject(style: Style, body: string | { src: string }, edit = false) {
  insertObjects([{ style, content: body }])
  if (edit) editObject(selected!)
}

function insertObjects(list: { style: Style; content: string | { src: string } }[]) {
  finish()
  const added: string[] = []
  store.editSlide((s) => list.reduce((slide, o) => {
    const r = addObject(slide, { 'box-sizing': 'border-box', ...o.style }, o.content)
    added.push(r.cls)
    return r.slide
  }, s))
  store.fresh()
  render()
  select(added)
}

export function objectStyle(): Style | null {
  return selected ? (getRules(store.slideText)[selected] ?? null) : null
}

export function patchObject(patch: Style) {
  editObjectSource((s, cls) => setRule(s, cls, { ...getRules(s)[cls], ...patch }))
}

/** Change each selected object in the slide's source, as one step. */
export function editObjectSource(fn: (slide: string, cls: string) => string) {
  if (!picked.length) return
  store.editSlide((s) => picked.reduce(fn, s))
  store.fresh()
  hooks.changed()
}

export function deleteObject() {
  editObjectSource(removeObject)
  selectObject(null)
}

/** Bring to the front or back, keeping the order among the selected. */
export function stack(front: boolean) {
  const order = getObjects(store.slideText).map((o) => o.cls).filter((c) => picked.includes(c))
  if (!front) order.reverse()
  store.editSlide((s) => order.reduce((t, cls) => reorderObject(t, cls, front), s))
  store.fresh()
  hooks.changed()
}

export function copyObject() {
  const src = store.slideText
  const list = getObjects(src).flatMap((o) => {
    const el = picked.includes(o.cls) && objectEl(o.cls)
    if (!el) return []
    // Pasted onto the slide itself, so count from there.
    const b = boxOf(el)
    return [{ style: { ...o.style, left: px(b.x), top: px(b.y) }, content: objectContent(src, o) }]
  })
  if (list.length) clipboard = list
  return !!list.length
}

export function pasteObject() {
  if (!clipboard.length) return false
  const shift = (v: string | undefined) => (v?.endsWith('px') ? px(parseFloat(v) + 24) : (v ?? ''))
  clipboard = clipboard.map(({ style, content }) => ({ content, style: { ...style, left: shift(style.left), top: shift(style.top) } }))
  insertObjects(clipboard)
  return true
}

// ---- Several objects ----

const isLocked = (cls: string) => !!objectEl(cls)?.classList.contains('mm-locked')

/** The selected objects that move on their own: not columns, nor things inside another selected box. */
function movable() {
  const els = picked.map((cls) => ({ cls, el: objectEl(cls)! })).filter(({ cls, el }) => el && !isLocked(cls))
  return els.filter(({ el }) => !els.some((o) => o.el !== el && o.el.contains(el))).map((o) => ({ ...o, box: boxOf(o.el), from: originOf(o.el) }))
}

function toggle(cls: string) {
  // Columns stay put, so they do not join a group.
  const rest = picked.filter((c) => c !== cls && !isLocked(c))
  select(picked.includes(cls) ? rest : [...rest, cls])
}

export function selectAll() {
  select(getObjects(store.slideText).filter((o) => !o.locked && objectEl(o.cls)).map((o) => o.cls))
}

/** Move the objects by changing `left` and `top` only. */
function place(slide: string, items: { cls: string; box: Box; from: { x: number; y: number } }[]) {
  return items.reduce((s, { cls, box, from }) => {
    const next: Style = { ...getRules(s)[cls], left: px(box.x - from.x), top: px(box.y - from.y) }
    delete next.right
    delete next.bottom
    return setRule(s, cls, next)
  }, slide)
}

export function arrangeObjects(how: Arrangement) {
  const items = movable()
  if (!items.length) return
  const k = scaleOf()
  const { width, height } = content().getBoundingClientRect()
  const boxes = arrange(items.map((i) => i.box), how, { x: 0, y: 0, w: width / k, h: height / k })
  store.editSlide((s) => place(s, items.map((item, i) => ({ ...item, box: boxes[i] }))))
  store.fresh()
  hooks.changed()
}

/** Drag over empty space to select the objects inside the frame. */
function marquee(e: PointerEvent, add: boolean) {
  const before = add ? picked.filter((c) => !isLocked(c)) : []
  if (!add) selectObject(null)
  let frame: HTMLElement | null = null
  let area = new DOMRect()
  const move = (ev: PointerEvent) => {
    if (!frame && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return
    frame ??= Object.assign(document.createElement('div'), { className: 'marquee' })
    if (!frame.isConnected) overlay.append(frame)
    area = new DOMRect(Math.min(e.clientX, ev.clientX), Math.min(e.clientY, ev.clientY), Math.abs(ev.clientX - e.clientX), Math.abs(ev.clientY - e.clientY))
    const b = board.getBoundingClientRect()
    Object.assign(frame.style, { left: `${area.x - b.x}px`, top: `${area.y - b.y}px`, width: `${area.width}px`, height: `${area.height}px` })
  }
  const stop = () => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', stop)
    removeEventListener('pointercancel', stop)
    if (!frame) return
    frame.remove()
    const inside = getObjects(store.slideText).filter((o) => {
      const r = !o.locked && objectEl(o.cls)?.getBoundingClientRect()
      return r && r.left >= area.left && r.right <= area.right && r.top >= area.top && r.bottom <= area.bottom
    }).map((o) => o.cls)
    select([...before.filter((c) => !inside.includes(c)), ...inside])
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', stop)
  addEventListener('pointercancel', stop)
}

// ---- Image objects ----

export function selectedImage(): { cls: string; src: string } | null {
  const o = picked.length === 1 ? objectState() : null
  const c = o && objectContent(store.slideText, o)
  return o && c && typeof c !== 'string' ? { cls: o.cls, src: c.src.replace(/&quot;/g, '"').replace(/&amp;/g, '&') } : null
}

/** Show another file in an image object, keeping its width. */
export function replaceImage(cls: string, src: string, ratio: number) {
  store.editSlide((s) => {
    const next = setImage(s, cls, src)
    const rule = getRules(next)[cls]
    return rule ? setRule(next, cls, { ...rule, height: px(parseFloat(rule.width) * ratio) || rule.height }) : next
  })
  store.fresh()
  if (objectEl(cls)) selectObject(cls)
}
/** Set by the main module; opens the diagram of the selected image, if it is one. */
export const imageEditor = { open: () => {} }

function editObject(cls: string, x?: number, y?: number) {
  const el = objectEl(cls)
  if (!el) return
  if (el.tagName === 'IMG') return /\.svg$/i.test(selectedImage()?.src ?? '') ? imageEditor.open() : undefined
  const hit = x === undefined ? null : (document.elementFromPoint(x, y!)?.closest<HTMLElement>('[data-mm-e]') ?? null)
  const target = hit && el.contains(hit) ? hit : el.querySelector<HTMLElement>('[data-mm-e]')
  if (target) {
    begin(target)
    caret(target, true)
    if (x !== undefined) caretFromPoint(target, x, y!)
    return
  }
  const o = getObjects(store.slideText).find((s) => s.cls === cls)!
  const open = /^<div[^>]*>\n{0,2}/.exec(store.slideText.slice(o.from))![0].length
  beginParagraph((p) => el.append(p), store.slideBase + o.from + open)
}

/** Free the block shown by `el` from the text, leaving everything else in place. */
function free(el: HTMLElement, range: [number, number]): string {
  const b = boxOf(el)
  const css = getComputedStyle(el)
  // Shrink to the text, so the box is easy to place; auto-scaled content needs its width.
  let w = b.w
  const scaled = '[data-auto-scaling], marp-auto-scaling, [display="true"]'
  const fixed = el.matches(scaled) || !!el.querySelector(scaled)
  if (!fixed) {
    const { width, maxWidth } = el.style
    Object.assign(el.style, { width: 'max-content', maxWidth: `${b.w}px` })
    w = boxOf(el).w
    Object.assign(el.style, { width, maxWidth })
  }
  const spare = b.w - w
  const x = b.x + (css.textAlign === 'center' ? spare / 2 : /^(right|end)$/.test(css.textAlign) ? spare : 0)
  const from = originOf(el)
  const img = el.querySelector('img:not(.emoji)')
  const size = img ? boxOf(img) : b
  const base = store.slideBase
  const { slide, cls } = detach(store.slideText, [range[0] - base, range[1] - base], {
    'box-sizing': 'border-box', left: px(x - from.x), top: px(b.y - from.y),
    ...(fixed ? { width: `${Math.ceil(b.w)}px` } : { width: 'max-content', 'max-width': `${Math.ceil(b.w)}px` }),
  }, {
    // Height and margins of the original, so the neighbours stay where they are.
    height: `${+b.h.toFixed(1)}px`, margin: `${css.marginTop} 0 ${css.marginBottom}`, 'flex-shrink': '0',
  }, { width: px(size.w), height: px(size.h), 'max-width': 'none' })
  store.editSlide(() => slide)
  store.fresh()
  render(true)
  return cls
}

/** Turn the block being edited into a free-positioned box at the same place. */
export function detachBlock() {
  const s = session
  if (!s || s.kind === 'cell') return
  const id = s.el.closest<HTMLElement>('[data-mm-b]')?.dataset.mmB
  finish()
  const el = id === undefined ? null : canvas.querySelector<HTMLElement>(`[data-mm-b="${id}"]`)
  const b = el && store.fresh().slides[store.current].blocks[+id!]
  if (el && b) selectObject(free(el, [b.from, b.to]))
}

/** Drag a block out of the text to anywhere. A press without movement is a click. */
export function dragOut(e: PointerEvent, el: HTMLElement, range: [number, number], click = () => {}) {
  const stop = () => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', up)
    removeEventListener('pointercancel', stop)
  }
  const up = () => {
    stop()
    click()
  }
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
    stop()
    const cls = free(el, range)
    selectObject(cls)
    drag(e, cls, '', true)
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', up)
  addEventListener('pointercancel', stop)
}

/** Return the selected object to the text it came from. */
export function returnToText() {
  editObjectSource(reattach)
  selectObject(null)
}

export const objectState = () => (selected ? (getObjects(store.slideText).find((o) => o.cls === selected) ?? null) : null)

export function toggleLock() {
  const o = objectState()
  if (o) editObjectSource((s, cls) => setLocked(s, cls, !o.locked))
}

// ---- Pointer ------------------------------------------------------------

function caretFromPoint(el: HTMLElement, x: number, y: number) {
  const r = document.caretRangeFromPoint(x, y)
  if (!r || !el.contains(r.startContainer)) return
  const sel = getSelection()!
  sel.removeAllRanges()
  sel.addRange(r)
}

let swallow = false
viewport.addEventListener('mousedown', (e) => {
  // The press that opened an edit already placed focus and caret.
  if (swallow) e.preventDefault()
  swallow = false
})

viewport.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const handle = (e.target as HTMLElement).dataset?.h
  if (handle && selected) return drag(e, selected, handle)
  if (session?.el.contains(e.target as Node)) {
    if ((e.target as Element).closest('[data-mm-tex]') && openMath(e.target as Element)) swallow = true
    return
  }
  if (document.activeElement instanceof HTMLElement && !session) document.activeElement.blur()
  finish()
  swallow = true
  const target = document.elementFromPoint(e.clientX, e.clientY)
  const add = e.shiftKey || e.ctrlKey
  if (!target || !canvas.contains(target)) return marquee(e, add)
  // Images in the text are dragged directly; a click edits as before.
  const holder = target.tagName === 'IMG' ? target.closest<HTMLElement>('p[data-mm-b]') : null
  const outer = target.closest('.mm-object')
  if (add) {
    const cls = outer && !outer.classList.contains('mm-locked') && getObjects(store.slideText).find((o) => outer.classList.contains(o.cls))?.cls
    if (cls) return toggle(cls)
    if (picked.length) return marquee(e, true)
  }
  if (holder && (!outer || outer.classList.contains('mm-locked')) && !holder.textContent?.trim() && holder.querySelectorAll('img').length === 1 && !target.classList.contains('emoji')) {
    const b = store.fresh().slides[store.current].blocks[+holder.dataset.mmB!]
    selectObject(null)
    return dragOut(e, holder, [b.from, b.to], () => begin(holder))
  }
  const obj = outer
  // In a column, text is edited at once and the column stays; its empty area selects it.
  const inColumn = !!obj?.classList.contains('mm-locked')
  if (obj && !(inColumn && target.closest('[data-mm-e], li, [data-mm-tex]'))) {
    const cls = getObjects(store.slideText).find((o) => obj.classList.contains(o.cls))?.cls
    if (cls) {
      // One of several: they move together, and a mere click picks this one.
      if (picked.length > 1 && picked.includes(cls)) return drag(e, cls, '', false, () => selectObject(cls))
      selectObject(cls)
      return inColumn ? undefined : drag(e, cls, '')
    }
  }
  // Beside the text of a list item still means that item.
  if (openMath(target)) return
  const el = target.closest<HTMLElement>('[data-mm-e]') ?? target.closest('li')?.querySelector<HTMLElement>('[data-mm-e]')
  if (!el) return marquee(e, false)
  begin(el)
  caret(el, true)
  caretFromPoint(el, e.clientX, e.clientY)
})

viewport.addEventListener('dblclick', (e) => {
  if (session) return
  if (selected && openMath(document.elementFromPoint(e.clientX, e.clientY))) return
  if (selected) return editObject(selected, e.clientX, e.clientY)
  const r = content().getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
  const k = scaleOf()
  insertObject({ left: px((e.clientX - r.x) / k), top: px((e.clientY - r.y) / k - 20), width: '400px' }, '', true)
})

const SNAP = 6

function drag(e: PointerEvent, cls: string, handle: string, join = false, click = () => {}) {
  const el = objectEl(cls)
  if (!el) return
  const deck: Deck = store.fresh()
  const index = store.current
  const src = slideSource(deck, index)
  const rule = getRules(src)[cls]
  const k = scaleOf()
  // Several objects keep their distances: their common frame moves and snaps.
  const items = !handle && picked.length > 1 ? movable() : [{ cls, el, box: boxOf(el), from: originOf(el) }]
  const start = bounds(items.map((i) => i.box))
  const from = originOf(el)
  const area = content().getBoundingClientRect()
  const others = getObjects(src).filter((o) => !items.some((i) => i.cls === o.cls)).map((o) => objectEl(o.cls)).filter((o) => !!o).map((o) => boxOf(o!))
  const xs = [0, area.width / k / 2, area.width / k, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])]
  const ys = [0, area.height / k / 2, area.height / k, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])]
  const snap = (edges: number[], lines: number[]) => {
    let best: { d: number; at: number } | null = null
    for (const p of edges) for (const at of lines) if (Math.abs(at - p) < SNAP / k && (!best || Math.abs(at - p) < Math.abs(best.d))) best = { d: at - p, at }
    return best
  }
  // Line up with the text as well.
  for (const block of content().querySelectorAll(':scope > :not(.mm-object)')) {
    const b = boxOf(block)
    if (!b.h || items.some((i) => block.contains(i.el))) continue
    xs.push(b.x)
    ys.push(b.y, b.y + b.h)
  }
  let moved = join
  let frame = 0
  let box = start

  /** The objects as they are now, while the frame is at `box`. */
  const moving = () => items.map((i) => ({ ...i, box: { ...i.box, x: i.box.x + box.x - start.x, y: i.box.y + box.y - start.y } }))

  const write = () => {
    frame = 0
    if (!handle) {
      store.change(replaceSlide(deck, index, place(src, moving())), { join: moved })
      moved = true
      return
    }
    const next: Style = { ...rule, left: px(box.x - from.x), top: px(box.y - from.y) }
    delete next.right
    delete next.bottom
    delete next['max-width']
    Object.assign(next, { width: px(box.w), height: px(box.h), 'box-sizing': 'border-box' })
    // Always patch the snapshot taken at drag start, so no re-render is needed per frame.
    store.change(replaceSlide(deck, index, setRule(src, cls, next)), { join: moved })
    moved = true
  }

  const move = (ev: PointerEvent) => {
    let dx = (ev.clientX - e.clientX) / k
    let dy = (ev.clientY - e.clientY) / k
    if (!dragging && Math.hypot(dx, dy) * k < 4) return
    dragging = true
    const guides: { x?: number; y?: number } = {}
    if (!handle) {
      if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
      box = { ...start, x: start.x + dx, y: start.y + dy }
      // Alt inverts the setting for one drag.
      if (settings.snap !== ev.altKey) {
        const sx = snap([box.x, box.x + box.w / 2, box.x + box.w], xs)
        const sy = snap([box.y, box.y + box.h / 2, box.y + box.h], ys)
        if (sx) [box.x, guides.x] = [box.x + sx.d, sx.at]
        if (sy) [box.y, guides.y] = [box.y + sy.d, sy.at]
      }
    } else {
      let [l, t, r, b] = [start.x, start.y, start.x + start.w, start.y + start.h]
      if (handle.includes('w')) l = Math.min(l + dx, r - 8)
      if (handle.includes('e')) r = Math.max(r + dx, l + 8)
      if (handle.includes('n')) t = Math.min(t + dy, b - 8)
      if (handle.includes('s')) b = Math.max(b + dy, t + 8)
      // Corners keep the proportions of images; Shift inverts that.
      if (handle.length === 2 && (el.tagName === 'IMG') !== ev.shiftKey) {
        const f = Math.max((r - l) / start.w, (b - t) / start.h)
        if (handle.includes('w')) l = r - start.w * f
        else r = l + start.w * f
        if (handle.includes('n')) t = b - start.h * f
        else b = t + start.h * f
      }
      box = { x: l, y: t, w: r - l, h: b - t }
      Object.assign(el.style, { width: px(box.w), height: px(box.h), maxWidth: 'none', boxSizing: 'border-box' })
    }
    if (handle) Object.assign(el.style, { left: px(box.x - from.x), top: px(box.y - from.y), right: 'auto', bottom: 'auto' })
    else for (const i of moving()) Object.assign(i.el.style, { left: px(i.box.x - i.from.x), top: px(i.box.y - i.from.y), right: 'auto', bottom: 'auto' })
    drawSelection(guides)
    frame ||= requestAnimationFrame(write)
  }
  const stop = () => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', stop)
    removeEventListener('pointercancel', stop)
    if (!dragging) return click()
    if (frame) cancelAnimationFrame(frame)
    write()
    dragging = false
    store.fresh()
    render(true)
    hooks.changed()
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', stop)
  addEventListener('pointercancel', stop)
}

export function nudge(dx: number, dy: number, join: boolean) {
  const items = movable().map((i) => ({ ...i, box: { ...i.box, x: i.box.x + dx, y: i.box.y + dy } }))
  if (!items.length) return
  const deck = store.fresh()
  store.change(replaceSlide(deck, store.current, place(slideSource(deck, store.current), items)), { join })
  store.fresh()
  hooks.changed()
}
