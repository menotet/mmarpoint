// Markdown <-> slide model. Pure text logic: no DOM access, so it is unit-testable.
//
// The Markdown source is the only state. Rendering records, for each editable
// piece of text, which source range produced it, so the canvas can write back.
import { Marp } from '@marp-team/marp-core'

export type EditKind = 'heading' | 'p' | 'li' | 'cell' | 'code'

export interface Editable {
  /** Source range of the text, without block markers such as `# ` or `- `. */
  from: number
  to: number
  kind: EditKind
  /** Source range of the enclosing top-level block. */
  block: [number, number]
}

export interface Slide {
  from: number
  to: number
  html: string
  edits: Editable[]
  notes: string[]
}

export interface Deck {
  text: string
  slides: Slide[]
  css: string
  width: number
  height: number
  dividers: number[]
}

export type Change = { from: number; to: number; insert: string }

const HR = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/

function lineStarts(text: string): number[] {
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}

/** Source offsets of the trimmed cells in one table row. */
export function cellRanges(line: string): [number, number][] {
  const bars: number[] = []
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '|') bars.push(i)
  }
  const cells: [number, number][] = []
  let start = 0
  for (const bar of [...bars, line.length]) {
    cells.push([start, bar])
    start = bar + 1
  }
  if (cells.length > 1 && !line.slice(...cells[0]).trim()) cells.shift()
  if (cells.length > 1 && !line.slice(...cells.at(-1)!).trim() && /\|\s*$/.test(line)) cells.pop()
  return cells.map(([a, b]) => {
    const raw = line.slice(a, b)
    const lead = raw.length - raw.trimStart().length
    // Keep one space of padding on each side of a blank cell.
    const pad = Math.min(1, raw.length)
    return raw.trim() ? [a + lead, a + lead + raw.trim().length] : [a + pad, Math.max(a + pad, b - 1)]
  })
}

interface Collected {
  slides: { from: number; sep: number; edits: Editable[] }[]
}

/** markdown-it rule: tag editable tokens with data-mm-e and collect their ranges. */
function sourceMapPlugin(md: any, out: { current: Collected }) {
  md.renderer.rules.mm_open = (tokens: any[], i: number) =>
    `<span data-mm-e="${tokens[i].meta.id}">`
  md.renderer.rules.mm_close = () => '</span>'
  md.renderer.rules.list_item_open = (tokens: any[], i: number, options: any, _env: any, self: any) => {
    const id = tokens[i].meta?.mmEmpty
    return self.renderToken(tokens, i, options) + (id === undefined ? '' : `<span data-mm-e="${id}" data-mm-empty=""></span>`)
  }

  md.core.ruler.push('mm_source_map', (state: any) => {
    const collected: Collected = { slides: [] }
    out.current = collected
    if (state.inlineMode) return
    const src: string = state.src
    const starts = lineStarts(src)
    const lineAt = (n: number) => src.slice(starts[n] ?? src.length, n + 1 < starts.length ? starts[n + 1] - 1 : src.length)
    const lineEnd = (n: number) => (starts[n] ?? src.length) + lineAt(n).length
    const tokens: any[] = state.tokens
    let slide: Collected['slides'][number] | undefined
    let base = 0
    let block: [number, number] = [0, 0]
    let row = { line: -1, cell: 0 }
    let bodyLine = 0

    const add = (from: number, to: number, kind: EditKind) => {
      slide!.edits.push({ from, to, kind, block })
      return slide!.edits.length - 1
    }
    const mark = (token: any, id: number, empty: boolean) => {
      token.attrSet('data-mm-e', String(id))
      if (empty) token.attrSet('data-mm-empty', '')
    }

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t.type === 'front_matter') {
        bodyLine = t.map[1]
        if (slide) slide.from = starts[bodyLine] ?? src.length
        continue
      }
      if (t.type === 'marpit_slide_open') {
        const n = collected.slides.length
        const line = t.map[0]
        const explicit = n > 0 && HR.test(lineAt(line))
        const sep = n === 0 ? 0 : starts[line]
        slide = { sep, from: n === 0 ? 0 : explicit ? (starts[line + 1] ?? src.length) : sep, edits: [] }
        collected.slides.push(slide)
        base = t.level + 1
        continue
      }
      if (!slide) continue
      if (t.level === base && t.map) block = [starts[t.map[0]], lineEnd(t.map[1] - 1)]
      if (t.level === base && t.map) {
        // Block maps may include trailing blank lines.
        block[1] = block[0] + src.slice(block[0], block[1]).trimEnd().length
      }

      if (t.type === 'tr_open') row = { line: t.map ? t.map[0] : -1, cell: 0 }
      else if ((t.type === 'th_open' || t.type === 'td_open') && row.line >= 0) {
        const range = cellRanges(lineAt(row.line))[row.cell++]
        if (range) {
          const s = starts[row.line]
          mark(t, add(s + range[0], s + range[1], 'cell'), !src.slice(s + range[0], s + range[1]).trim())
        }
      } else if (t.type === 'fence' && t.map && t.map[1] - t.map[0] > 2 && /^(```|~~~)/.test(lineAt(t.map[0]))) {
        mark(t, add(starts[t.map[0] + 1], lineEnd(t.map[1] - 2), 'code'), false)
      } else if (t.type === 'list_item_open' && !/paragraph_open|heading_open/.test(tokens[i + 1]?.type)) {
        if (tokens[i + 1]?.type === 'list_item_close') {
          const end = lineEnd(t.map[0])
          // Marpit has already collected the token list, so extend this token's
          // output instead of inserting new block tokens.
          t.meta = { ...t.meta, mmEmpty: add(end, end, 'li') }
        }
      } else if (t.map && (t.type === 'inline' || (t.type === 'marpit_hidden_inline' && tokens[i - 1].type === 'heading_open'))) {
        // Marpit renames the inline token of a heading without visible text.
        const open = tokens[i - 1]
        const isHeading = open.type === 'heading_open'
        if (!isHeading && open.type !== 'paragraph_open') continue
        const [first, last] = [t.map[0], t.map[1] - 1]
        const line = lineAt(first)
        const lines: string[] = t.content.split('\n')
        let from: number
        let to: number
        const atx = isHeading && /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*#{1,6}(?=[ \t]|$)[ \t]*/.exec(line)
        if (atx) {
          from = starts[first] + atx[0].length
          to = from + t.content.length
        } else {
          from = starts[first] + line.trimEnd().length - lines[0].trimEnd().length
          to = starts[first + lines.length - 1] + lineAt(first + lines.length - 1).trimEnd().length
          if (first + lines.length - 1 > last) continue
        }
        // Never offer an edit whose range does not match what was parsed.
        if (!src.slice(from, to).startsWith(lines[0].trimEnd())) continue
        const inItem = tokens[i - 2]?.type === 'list_item_open'
        const kind: EditKind = isHeading ? 'heading' : inItem ? 'li' : 'p'
        const id = add(from, to, kind)
        if (open.hidden) {
          const a = new state.Token('mm_open', '', 0)
          a.meta = { id }
          t.children = [a, ...t.children, new state.Token('mm_close', '', 0)]
        } else mark(open, id, !t.content.replace(/<!--[\s\S]*?-->/g, '').trim())
      }
    }
  })
}

export class DeckRenderer {
  private collected: { current: Collected } = { current: { slides: [] } }
  private marp = new Marp({ script: false })

  constructor() {
    sourceMapPlugin(this.marp.markdown, this.collected)
  }

  render(text: string): Deck {
    const { html, css, comments } = this.marp.render(text, { htmlAsArray: true })
    const raw = this.collected.current.slides
    const size = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(html[0] ?? '')
    const divider = (this.marp as any).lastGlobalDirectives?.headingDivider
    return {
      text,
      css,
      width: size ? +size[1] : 1280,
      height: size ? +size[2] : 720,
      dividers: Array.isArray(divider) ? divider : divider ? Array.from({ length: divider }, (_, i) => i + 1) : [],
      slides: raw.map((s, i) => ({
        from: s.from,
        to: i + 1 < raw.length ? raw[i + 1].sep : text.length,
        html: html[i],
        edits: s.edits,
        notes: comments[i] ?? [],
      })),
    }
  }

  /** Whether two inline sources produce the same output. */
  sameInline(a: string, b: string): boolean {
    const norm = (s: string) => this.marp.markdown.renderInline(s.replace(/<!--[\s\S]*?-->/g, '').trim()).replace(/<br\s*\/?>\s*/g, '<br>').replace(/\s+/g, ' ')
    return norm(a) === norm(b)
  }
}

/** Plain rendering for export, without editor attributes. */
export function renderForExport(text: string) {
  return new Marp({ script: true }).render(text)
}

/** Smallest single replacement turning `a` into `b`. */
export function diff(a: string, b: string): Change | null {
  if (a === b) return null
  let start = 0
  const max = Math.min(a.length, b.length)
  while (start < max && a[start] === b[start]) start++
  let end = 0
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) }
}

// ---- Slides -------------------------------------------------------------

const trimLines = (s: string) => s.replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '')

export const slideSource = (deck: Deck, i: number) => trimLines(deck.text.slice(deck.slides[i].from, deck.slides[i].to))

/** Rebuild the document from per-slide sources, keeping the front matter. */
export function joinSlides(deck: Deck, parts: string[]): string {
  const head = deck.text.slice(0, deck.slides[0].from)
  const startsWithDivider = (s: string) => {
    const m = /^(#{1,6})(?:[ \t]|$)/m.exec(s.split('\n', 1)[0])
    return !!m && deck.dividers.includes(m[1].length)
  }
  let body = parts[0] ?? ''
  for (const part of parts.slice(1)) body += startsWithDivider(part) ? `\n\n${part}` : `\n\n---\n\n${part}`
  return `${head}${head ? '\n' : ''}${body}\n`
}

export function withSlides(deck: Deck, edit: (parts: string[]) => string[]): string {
  return joinSlides(deck, edit(deck.slides.map((_, i) => slideSource(deck, i))))
}

export function replaceSlide(deck: Deck, i: number, source: string): string {
  const { from, to } = deck.slides[i]
  const old = deck.text.slice(from, to)
  const lead = /^(?:[ \t]*\n)*/.exec(old)![0] || (from > 0 ? '\n' : '')
  const tail = i + 1 < deck.slides.length ? '\n\n' : '\n'
  return deck.text.slice(0, from) + lead + trimLines(source) + tail + deck.text.slice(to)
}

// ---- Front matter and directives ----------------------------------------

const FRONT = /^---[ \t]*\n([\s\S]*?)\n?---[ \t]*(?:\n|$)/

const yamlValue = (v: string) => (/^[\w.%\-]+$/.test(v) ? v : JSON.stringify(v))
const readYaml = (v: string) => {
  const s = v.trim()
  if (/^".*"$/.test(s)) {
    try {
      return JSON.parse(s) as string
    } catch {
      /* keep the raw text */
    }
  }
  return /^'.*'$/.test(s) ? s.slice(1, -1).replace(/''/g, "'") : s
}

export function getGlobal(text: string, key: string): string {
  const m = new RegExp(`^${key}[ \\t]*:(.*)$`, 'm').exec(FRONT.exec(text)?.[1] ?? '')
  return m ? readYaml(m[1]) : ''
}

export function setGlobal(text: string, key: string, value: string): string {
  const m = FRONT.exec(text)
  if (!m) return value ? `---\nmarp: true\n${key}: ${yamlValue(value)}\n---\n\n${text}` : text
  const lines = m[1] ? m[1].split('\n') : []
  const at = lines.findIndex((l) => new RegExp(`^${key}[ \\t]*:`).test(l))
  if (at >= 0) {
    let end = at + 1
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++
    lines.splice(at, end - at, ...(value ? [`${key}: ${yamlValue(value)}`] : []))
  } else if (value) lines.push(`${key}: ${yamlValue(value)}`)
  return `---\n${lines.join('\n')}${lines.length ? '\n' : ''}---\n${text.slice(m[0].length)}`
}

const directive = (key: string) => new RegExp(`(<!--(?:(?!-->)[\\s\\S])*?(?:^|\\s|<!--))(_${key})[ \\t]*:[ \\t]*((?:(?!-->)[^\\n])*?)[ \\t]*(?=\\n|-->)`)

export function getDirective(slide: string, key: string): string {
  const m = directive(key).exec(slide)
  return m ? readYaml(m[3]) : ''
}

export function setDirective(slide: string, key: string, value: string): string {
  const re = directive(key)
  if (!re.test(slide)) return value ? `<!-- _${key}: ${yamlValue(value)} -->\n${slide}` : slide
  if (value) return slide.replace(re, (_, pre, k) => `${pre}${k}: ${yamlValue(value)} `.replace(/ $/, '') + ' ').replace(/ +\n/g, (s) => (s.length > 3 ? s : '\n'))
  return slide.replace(re, (_, pre) => pre).replace(/<!--\s*-->[ \t]*\n?/, '')
}

const COMMENT = /<!--([\s\S]*?)-->[ \t]*\n?/g

export function setNotes(slide: string, current: string[], value: string): string {
  const known = new Set(current.map((c) => c.trim()))
  const body = value.trim().replace(/--+>/g, '→')
  const insert = body ? `<!--\n${body}\n-->\n` : ''
  let placed = false
  const next = slide.replace(COMMENT, (all, inner) => {
    if (!known.has(inner.trim())) return all
    if (placed) return ''
    placed = true
    return insert
  })
  return placed || !insert ? next : `${slide}\n\n${insert}`
}

// ---- Free-positioned objects --------------------------------------------
// Stored as `<div class="mpN">` plus a rule in `<style scoped>`: Marp strips
// inline style attributes by default, but keeps classes and scoped styles.

export type Style = Record<string, string>

const SCOPED = /<style scoped>([\s\S]*?)<\/style>/g
const ruleRe = (cls: string) => new RegExp(`^[ \\t]*\\.${cls}[ \\t]*\\{([^}]*)\\}[ \\t]*\\n?`, 'm')

function parseStyle(css: string): Style {
  const style: Style = {}
  for (const decl of css.split(';')) {
    const at = decl.indexOf(':')
    if (at > 0) style[decl.slice(0, at).trim()] = decl.slice(at + 1).trim()
  }
  return style
}

const formatRule = (cls: string, s: Style) => `.${cls} { ${Object.entries(s).map(([k, v]) => `${k}: ${v};`).join(' ')} }\n`

export function getRules(slide: string): Record<string, Style> {
  const rules: Record<string, Style> = {}
  for (const block of slide.matchAll(SCOPED))
    for (const m of block[1].matchAll(/^[ \t]*\.([\w-]+)[ \t]*\{([^}]*)\}/gm)) rules[m[1]] = parseStyle(m[2])
  return rules
}

/** Set (or with null, remove) a class rule in the slide's scoped style. */
export function setRule(slide: string, cls: string, style: Style | null): string {
  const clean = style && Object.fromEntries(Object.entries(style).filter(([, v]) => v !== ''))
  const text = clean ? formatRule(cls, clean) : ''
  let done = false
  let hasBlock = false
  let next = slide.replace(SCOPED, (all, css: string) => {
    hasBlock = true
    if (done || !ruleRe(cls).test(css)) return all
    done = true
    const rest = css.replace(ruleRe(cls), () => text)
    return rest.trim() ? `<style scoped>${rest}</style>` : ''
  })
  if (done || !text) return trimLines(next)
  if (hasBlock) {
    next = slide.replace(/<\/style>/, () => `${text}</style>`)
    return next
  }
  return `${trimLines(slide)}\n\n<style scoped>\n${text}</style>`
}

export interface SlideObject {
  cls: string
  tag: 'div' | 'img'
  style: Style
  /** Range within the slide source. */
  from: number
  to: number
}

export function getObjects(slide: string): SlideObject[] {
  const objects: SlideObject[] = []
  for (const [cls, style] of Object.entries(getRules(slide))) {
    if (style.position !== 'absolute') continue
    const open = new RegExp(`^<(div|img)\\b[^>]*\\bclass="(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"[^>]*>`, 'm').exec(slide)
    if (!open) continue
    let to = open.index + open[0].length
    if (open[1] === 'div') {
      const tags = /<(\/?)div\b[^>]*>/g
      tags.lastIndex = to
      let depth = 1
      for (let m = tags.exec(slide); m && depth; m = tags.exec(slide)) {
        depth += m[1] ? -1 : 1
        to = m.index + m[0].length
      }
      if (depth) continue
    }
    objects.push({ cls, tag: open[1] as 'div' | 'img', style, from: open.index, to })
  }
  return objects.sort((a, b) => a.from - b.from)
}

export function freeClass(slide: string): string {
  let n = 1
  while (new RegExp(`\\bmp${n}\\b`).test(slide)) n++
  return `mp${n}`
}

/** Insert Markdown content before the trailing style/notes of a slide. */
export function appendContent(slide: string, content: string): string {
  const tail = /(?:\s*(?:<style scoped>(?:(?!<\/style>)[\s\S])*<\/style>|<!--(?:(?!-->)[\s\S])*-->))+\s*$/.exec(slide)
  const at = tail ? tail.index : slide.length
  const before = trimLines(slide.slice(0, at))
  const after = trimLines(slide.slice(at))
  return [before, content, after].filter(Boolean).join('\n\n')
}

/** Themes give paragraphs margins that would push text off-centre in a box. */
const BOX_RESET = 'section > div > :only-child { margin: 0; }\n'

export function addObject(slide: string, style: Style, content: string | { src: string }): { slide: string; cls: string } {
  const cls = freeClass(slide)
  const html = typeof content === 'string' ? `<div class="${cls}">\n\n${content}\n\n</div>` : `<img class="${cls}" src="${content.src}">`
  let next = setRule(appendContent(slide, html), cls, { position: 'absolute', ...style })
  if (typeof content === 'string' && !next.includes(BOX_RESET)) next = next.replace(/<style scoped>\n?/, (m) => `${m.trimEnd()}\n${BOX_RESET}`)
  return { cls, slide: next }
}

export function removeObject(slide: string, cls: string): string {
  const o = getObjects(slide).find((x) => x.cls === cls)
  if (!o) return slide
  const cut = `${trimLines(slide.slice(0, o.from))}\n\n${trimLines(slide.slice(o.to))}`
  const next = setRule(trimLines(cut), cls, null)
  if (getObjects(next).some((x) => x.tag === 'div')) return next
  return trimLines(next.replace(BOX_RESET, '').replace(/<style scoped>\s*<\/style>/, ''))
}

/** Source of an object without its wrapper, for copy and duplicate. */
export function objectContent(slide: string, o: SlideObject): string | { src: string } {
  const html = slide.slice(o.from, o.to)
  if (o.tag === 'img') return { src: /\bsrc="([^"]*)"/.exec(html)?.[1] ?? '' }
  return trimLines(html.replace(/^<div[^>]*>/, '').replace(/<\/div>$/, ''))
}

/** Move an object to the front or back by changing its source order. */
export function reorderObject(slide: string, cls: string, front: boolean): string {
  const all = getObjects(slide)
  const o = all.find((x) => x.cls === cls)
  const other = front ? all.at(-1) : all[0]
  if (!o || !other || other === o) return slide
  const html = slide.slice(o.from, o.to)
  const at = front ? other.to : other.from
  const cut = (s: string) => s.replace(/\n{3,}/g, '\n\n')
  return front
    ? slide.slice(0, o.from) + cut(slide.slice(o.to, at).replace(/^\n+/, '')) + `\n\n${html}` + slide.slice(at)
    : slide.slice(0, at) + `${html}\n\n` + slide.slice(at, o.from).replace(/\n+$/, '') + slide.slice(o.to)
}

// ---- Tables -------------------------------------------------------------

export function editTable(table: string, line: number, cell: number, op: 'row' | 'col' | 'delrow' | 'delcol'): string {
  const rows = table.split('\n').map((l) => cellRanges(l).map(([a, b]) => l.slice(a, b)))
  const cols = rows[0].length
  if (op === 'row') rows.splice(Math.max(line, 1) + 1, 0, Array(cols).fill(''))
  if (op === 'delrow' && line > 1) rows.splice(line, 1)
  if (op === 'col') rows.forEach((r, i) => r.splice(cell + 1, 0, i === 1 ? '---' : ''))
  if (op === 'delcol' && cols > 1) rows.forEach((r) => r.splice(cell, 1))
  return rows.map((r) => `| ${r.map((c) => c || ' ').join(' | ')} |`).join('\n')
}

// ---- Block type ---------------------------------------------------------

/** Change the marker of the line containing an editable (`# `, `- `, `1. ` or none). */
export function setMarker(line: string, marker: string): string {
  const m = /^([ \t]*)(?:#{1,6}(?:[ \t]+|$)|(?:[-*+]|\d+[.)])(?:[ \t]+|$))?/.exec(line)!
  const indent = /^(?:[-*+]|\d)/.test(marker) ? m[1] : ''
  return indent + marker + line.slice(m[0].length)
}
