// The CodeMirror document is the single source of truth; everything else is derived.
import { basicSetup } from 'codemirror'
import { diff as textDiff } from '@codemirror/merge'
import { markdown } from '@codemirror/lang-markdown'
import { yamlFrontmatter } from '@codemirror/lang-yaml'
import { indentWithTab, isolateHistory, redo, undo } from '@codemirror/commands'
import { Annotation, Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction, type ChangeDesc } from '@codemirror/state'
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view'
import { convertFileSrc } from '@tauri-apps/api/core'
import { DeckRenderer, diff, replaceSlide, slideSource, type Change, type Deck } from './deck'

import { onSettings, settings } from './settings'

export const renderer = new DeckRenderer()
/** Marks changes made by the active canvas text edit, which tracks its own range. */
const ownEdit = Annotation.define<boolean>()

const wrapping = new Compartment()
const wrap = () => (settings.wrapCode ? EditorView.lineWrapping : [])

type Marks = { slide: [number, number]; active: [number, number] | null }
const setMarks = StateEffect.define<Marks>()
const currentLine = Decoration.line({ class: 'mm-current' })
const activeLine = Decoration.line({ class: 'mm-active' })
const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue
      const { doc } = tr.state
      const clamp = (n: number) => Math.min(Math.max(n, 0), doc.length)
      const b = new RangeSetBuilder<Decoration>()
      const { slide, active } = e.value
      const last = doc.lineAt(clamp(slide[1])).number
      for (let n = doc.lineAt(clamp(slide[0])).number; n <= last; n++) {
        const line = doc.line(n)
        b.add(line.from, line.from, active && line.to >= active[0] && line.from <= active[1] ? activeLine : currentLine)
      }
      value = b.finish()
    }
    return value
  },
  provide: (f) => EditorView.decorations.from(f),
})

class Store {
  view!: EditorView
  deck!: Deck
  current = 0
  path: string | null = null
  crlf = false
  stamp: string | null = null
  savedText = ''

  /** Called after every render, with whether the slide selection moved. */
  onRender: () => void = () => {}
  onSelect: () => void = () => {}
  /** Lets the canvas shift its ranges when others change the text. */
  onForeignChange: (changes: ChangeDesc) => void = () => {}

  private dirty = true
  private timer = 0
  private renderMs = 0
  private styleTag = document.head.appendChild(document.createElement('style'))

  init(parent: HTMLElement, text: string) {
    this.view = new EditorView({ parent, state: this.createState(text) })
    this.savedText = text
    this.fresh()
    onSettings(() => this.view.dispatch({ effects: wrapping.reconfigure(wrap()) }))
  }

  private createState(text: string) {
    return EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        yamlFrontmatter({ content: markdown() }),
        keymap.of([indentWithTab]),
        wrapping.of(wrap()),
        marksField,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            if (!u.transactions.some((t) => t.annotation(ownEdit))) this.onForeignChange(u.changes)
            this.dirty = true
            this.schedule()
          }
          if (u.selectionSet && u.view.hasFocus) this.followCursor()
        }),
      ],
    })
  }

  get text() {
    return this.view.state.doc.toString()
  }
  get modified() {
    return this.text !== this.savedText
  }

  load(text: string, path: string | null, crlf = false, stamp: string | null = null) {
    this.path = path
    this.crlf = crlf
    this.stamp = stamp
    this.savedText = text
    this.current = 0
    this.view.setState(this.createState(text))
    this.dirty = true
    this.fresh()
  }

  private schedule() {
    if (this.timer) return
    // Back off on heavy decks so typing stays responsive.
    this.timer = window.setTimeout(() => this.fresh(), Math.min(150, Math.max(12, this.renderMs)))
  }

  /** Render now if the text changed, and return the up-to-date deck. */
  fresh(): Deck {
    if (!this.dirty) return this.deck
    clearTimeout(this.timer)
    this.timer = 0
    this.dirty = false
    const t0 = performance.now()
    const deck = renderer.render(this.text)
    deck.css = localize(deck.css, this.path)
    for (const s of deck.slides) s.html = localize(s.html, this.path)
    this.deck = deck
    this.current = Math.min(this.current, deck.slides.length - 1)
    if (this.styleTag.textContent !== deck.css) this.styleTag.textContent = deck.css
    if (this.view.hasFocus) this.followCursor()
    this.onRender()
    this.renderMs = performance.now() - t0
    return deck
  }

  /** Render again although the text is the same, e.g. with another theme. */
  rerender() {
    this.dirty = true
    this.fresh()
  }

  private followCursor() {
    if (this.dirty) return // fresh() will follow once offsets are valid
    const pos = this.view.state.selection.main.head
    let i = this.deck.slides.length - 1
    while (i > 0 && this.sepOf(i) > pos) i--
    if (i !== this.current) {
      this.current = i
      this.onSelect()
    }
  }

  private sepOf(i: number) {
    return i ? this.deck.slides[i - 1].to : 0
  }

  select(i: number, reveal = true) {
    const deck = this.fresh()
    this.current = Math.max(0, Math.min(i, deck.slides.length - 1))
    if (reveal) this.view.dispatch({ effects: EditorView.scrollIntoView(deck.slides[this.current].from, { y: 'start', yMargin: 24 }) })
    this.onSelect()
  }

  /** Highlight the current slide, and the active element, in the code. */
  mark(active: [number, number] | null) {
    const s = this.deck.slides[this.current]
    this.view.dispatch({ effects: setMarks.of({ slide: [s.from, Math.max(s.from, s.to - 1)], active }) })
  }

  /** Replace the document, sending only the difference to the code editor. */
  change(next: string, opts: { join?: boolean; own?: boolean; reveal?: boolean } = {}) {
    const change = diff(this.text, next)
    if (!change) return
    const annotations = [
      // "input.type.compose" is CodeMirror's event that always extends the last undo step.
      Transaction.userEvent.of(opts.join ? 'input.type.compose' : opts.own ? 'input.type' : 'input.mmarpoint'),
      ...(opts.own ? [ownEdit.of(true)] : []),
      ...(opts.join || opts.own ? [] : [isolateHistory.of('before')]),
    ]
    this.view.dispatch({
      changes: change,
      annotations,
      effects: opts.reveal === false ? [] : EditorView.scrollIntoView(Math.min(change.from, next.length), { y: 'nearest', yMargin: 40 }),
    })
  }

  /**
   * Bring in text from another program as small separate changes, so the caret,
   * an open edit and the shown slide stay where they are. Returns where it changed.
   */
  applyExternal(next: string, undoable: boolean, before: (changes: Change[]) => void): number | null {
    const deck = this.fresh()
    const changes = textDiff(this.text, next).map((c) => ({ from: c.fromA, to: c.toA, insert: next.slice(c.fromB, c.toB) }))
    if (!changes.length) return null
    before(changes)
    const tr = this.view.state.update({
      changes,
      // Undo is for this window's own edits.
      annotations: undoable ? isolateHistory.of('full') : Transaction.addToHistory.of(false),
    })
    // Follow the shown slide to where most of its text went: its start alone is
    // ambiguous when a slide is added right above it.
    const { from, to } = deck.slides[this.current]
    this.view.dispatch(tr)
    const ends = renderer.render(this.text).slides.map((s) => s.to)
    const votes = ends.map(() => 0)
    for (let p = from; p < to; p++) {
      if (!deck.text[p].trim() || tr.changes.touchesRange(p, p + 1) === 'cover') continue
      const at = tr.changes.mapPos(p, 1)
      const i = ends.findIndex((end) => at < end)
      if (i >= 0) votes[i]++
    }
    const most = Math.max(...votes)
    this.current = most ? votes.indexOf(most) : Math.max(0, this.slideAt(tr.changes.mapPos(from, 1)))
    this.dirty = true
    this.fresh()
    const [first] = changes
    // Text added after a slide starts with the separator; what matters comes after it.
    const lead = /^\s*(?:---[ \t]*\n\s*)?/.exec(first.insert)![0].length
    return tr.changes.mapPos(first.from, -1) + (lead < first.insert.length ? lead : 0)
  }

  /** Index of the slide at an offset of the current text. */
  slideAt(pos: number): number {
    const slides = renderer.render(this.text).slides
    return slides.findLastIndex((_, i) => (i ? slides[i - 1].to : 0) <= pos)
  }

  editSlide(fn: (source: string) => string, i = this.current) {
    const deck = this.fresh()
    const before = slideSource(deck, i)
    const after = fn(before)
    if (after !== before) this.change(replaceSlide(deck, i, after))
  }

  get slideText() {
    return slideSource(this.fresh(), this.current)
  }

  /** Document offset where `slideText` starts. */
  get slideBase() {
    const s = this.fresh().slides[this.current]
    return s.from + /^(?:[ \t]*\n)*/.exec(this.deck.text.slice(s.from, s.to))![0].length
  }

  undo() {
    undo(this.view)
    this.fresh()
  }
  redo() {
    redo(this.view)
    this.fresh()
  }
}

/** Absolute path of a deck-relative image reference, or null for web/data URLs. */
export function resolveImage(ref: string, docPath: string | null): string | null {
  let p = ref.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/^file:\/\/\//i, '')
  if (!p || /^(?:[a-z][a-z\d+.-]+:|\/\/|#)/i.test(p)) return null
  try {
    p = decodeURI(p)
  } catch {
    /* a literal % in the name */
  }
  if (/^(?:[a-z]:[\\/]|\/)/i.test(p)) return p
  return docPath ? docPath.replace(/[^\\/]*$/, '') + p : null
}

export const IMAGE_REF = /(<img\b[^>]*?\ssrc="|url\((?:&quot;|"|')?)([^"')]*?)(?=&quot;|"|'|\))/g

function localize(s: string, docPath: string | null) {
  return s.replace(IMAGE_REF, (all, pre, ref) => {
    const p = resolveImage(ref, docPath)
    return p ? pre + convertFileSrc(p, 'docimg') : all
  })
}

export const store = new Store()
