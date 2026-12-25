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

/** A top-level block. Blocks with the same `group` share a container (the slide or one box). */
export interface Block {
  from: number
  to: number
  /** Heading level, or 0. */
  level: number
  group: number
}

export interface Slide {
  from: number
  to: number
  html: string
  edits: Editable[]
  /** Source ranges of list items with their children, in whole lines. */
  items: [number, number][]
  blocks: Block[]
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

/** Indentation, marker and following space of a list item line. */
const ITEM = /^([ \t]*)([-*+]|\d+[.)])(?:([ \t]+)|$)/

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
  slides: { from: number; sep: number; edits: Editable[]; items: [number, number][]; blocks: Block[]; group: number }[]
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

  // Formulas carry their TeX, so the canvas can keep and edit them as units.
  for (const rule of ['marp_math_block', 'marp_math_inline']) {
    const render = md.renderer.rules[rule]
    if (!render) continue
    md.renderer.rules[rule] = (...args: any[]) => {
      const token = args[0][args[1]]
      const block = token.meta?.mmBlock
      return render(...args).replace(/^\s*<[\w-]+/, (tag: string) =>
        `${tag} data-mm-tex="${md.utils.escapeHtml(token.content.trim())}"${block === undefined ? '' : ` data-mm-b="${block}"`}`)
    }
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
    let open: number[] = []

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
        slide = { sep, from: n === 0 ? 0 : explicit ? (starts[line + 1] ?? src.length) : sep, edits: [], items: [], blocks: [], group: 0 }
        collected.slides.push(slide)
        base = t.level + 1
        open = [0]
        continue
      }
      if (!slide) continue
      if (t.level === base && t.map) block = [starts[t.map[0]], lineEnd(t.map[1] - 1)]
      if (t.level === base && t.map) {
        // Block maps may include trailing blank lines.
        block[1] = block[0] + src.slice(block[0], block[1]).trimEnd().length
      }

      if (t.level === base && t.map && t.nesting >= 0 && !/^marpit_(comment|style)/.test(t.type)) {
        if (t.type === 'html_block' && /<\/?div\b/.test(t.content)) {
          for (const [, end] of t.content.matchAll(/<(\/?)div\b/g)) end ? open.length > 1 && open.pop() : open.push(++slide.group)
        }
        else if (!/^\s*<img class="mp/.test(t.content)) {
          const id = String(slide.blocks.length)
          if (t.type === 'marp_math_block') t.meta = { ...t.meta, mmBlock: id }
          else t.attrSet('data-mm-b', id)
          slide.blocks.push({ from: block[0], to: block[1], level: t.type === 'heading_open' ? +t.tag[1] : 0, group: open.at(-1)! })
        }
      }
      if (t.type === 'list_item_open' && ITEM.test(lineAt(t.map[0])) && !slide.items.some(([a]) => a === starts[t.map[0]])) {
        const a = starts[t.map[0]]
        t.attrSet('data-mm-i', String(slide.items.length))
        slide.items.push([a, a + src.slice(a, lineEnd(t.map[1] - 1)).trimEnd().length])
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
  private preview = new Marp({ script: false })

  constructor() {
    sourceMapPlugin(this.marp.markdown, this.collected)
  }

  private own = new Map<string, string>()
  /** CSS of the added themes. */
  themes = () => [...this.own.values()]

  /** Register a theme and return its name. Throws if the CSS is unusable. */
  addTheme(css: string): string {
    const { name } = this.marp.themeSet.add(css)
    this.preview.themeSet.add(css)
    this.own.set(name, css)
    return name
  }
  removeTheme(name: string) {
    this.own.delete(name)
    this.marp.themeSet.delete(name)
    this.preview.themeSet.delete(name)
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
        items: s.items,
        blocks: s.blocks,
        notes: comments[i] ?? [],
      })),
    }
  }

  /** A formula as this deck will show it, and whether it has an error. */
  math(tex: string, display: boolean, head = ''): { html: string; error: boolean } {
    const source = display ? displayMath(tex) : inlineMath(tex)
    const { html } = this.preview.render(`${head}${source}`, { htmlAsArray: true })
    const body = /<section[^>]*>([\s\S]*)<\/section>/.exec(html[0])?.[1] ?? ''
    // Unknown commands are not errors to either engine: they print the name, backslash included.
    const undefinedMacro = /"mtext" fill="red"[^>]*><path data-c="5C"|<mtext>\\/.test(body)
    return { html: body, error: undefinedMacro || /data-mjx-error|katex-error|data-background="true"/.test(body) }
  }

  /** Whether two inline sources produce the same output. */
  sameInline(a: string, b: string): boolean {
    const norm = (s: string) => this.marp.markdown.renderInline(s.replace(/<!--[\s\S]*?-->/g, '').trim()).replace(/<br\s*\/?>\s*/g, '<br>').replace(/\s+/g, ' ')
    return norm(a) === norm(b)
  }
}

/** Plain rendering for export, without editor attributes. */
export function renderForExport(text: string, themes: string[] = []) {
  const marp = new Marp({ script: true })
  for (const css of themes) marp.themeSet.add(css)
  return marp.render(text)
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
  /** Columns are locked: they stay put while their content is edited. */
  locked: boolean
  /** The space it keeps in the text, when it was moved out of there. */
  slot?: [number, number]
}

/** End of the `<div>` whose opening tag ends at `at`, or -1. */
function divEnd(text: string, at: number): number {
  const tags = /<(\/?)div\b[^>]*>/g
  tags.lastIndex = at
  let depth = 1
  for (let m = tags.exec(text); m; m = tags.exec(text)) {
    depth += m[1] ? -1 : 1
    if (!depth) return m.index + m[0].length
  }
  return -1
}

export function getObjects(slide: string): SlideObject[] {
  const objects: SlideObject[] = []
  for (const [cls, style] of Object.entries(getRules(slide))) {
    if (style.position !== 'absolute') continue
    const open = new RegExp(`^<(div|img)\\b[^>]*\\bclass="(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"[^>]*>`, 'm').exec(slide)
    if (!open) continue
    let to = open.index + open[0].length
    if (open[1] === 'div') {
      to = divEnd(slide, to)
      if (to < 0) continue
    }
    const wrap = /<div class="slot\d+">\s*$/.exec(slide.slice(0, open.index))
    const slot: [number, number] | undefined = wrap ? [wrap.index, divEnd(slide, wrap.index + wrap[0].length)] : undefined
    objects.push({ cls, tag: open[1] as 'div' | 'img', style, from: open.index, to, locked: /\bclass="[^"]*\bcol\b/.test(open[0]), slot })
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

/** Earlier versions reset margins for every box at once, which also shifted columns. */
const OLD_RESET = 'section > div > :only-child { margin: 0; }\n'
/** Themes give paragraphs margins that would push text off-centre in a box. */
const boxReset = (cls: string) => `.${cls} > :only-child { margin: 0; }\n`

/** A new object's tag and rules, with the tag placed by `place`. */
function putObject(slide: string, style: Style, content: string | { src: string }, place: (html: string, cls: string) => string) {
  const cls = freeClass(slide)
  const isText = typeof content === 'string'
  const html = isText ? `<div class="${cls}">\n\n${content}\n\n</div>` : `<img class="${cls}" src="${content.src.replace(/"/g, '&quot;')}">`
  let next = setRule(place(html, cls), cls, { position: 'absolute', ...style })
  if (isText) next = next.replace(ruleRe(cls), (rule) => rule + boxReset(cls))
  return { cls, slide: next }
}

export const addObject = (slide: string, style: Style, content: string | { src: string }) =>
  putObject(slide, style, content, (html) => appendContent(slide, html))

/**
 * Free a block from the text without disturbing anything else: it becomes an
 * object, and a slot of the same height stays in its place. The Markdown order
 * does not change.
 */
export function detach(slide: string, [from, to]: [number, number], style: Style, slot: Style, size: Style) {
  const source = slide.slice(from, to)
  // A plain image becomes an image object, which can be resized.
  const image = /^!\[((?:\s*(?:w|h|width|height):[^\s\]]+)*)\s*\]\((?:<([^>]+)>|([^\s)]+))\)$/.exec(source.trim())
  const result = putObject(slide, image ? { ...style, ...size } : style, image ? { src: image[2] ?? image[3] } : source, (html, cls) => {
    const wrapped = `<div class="slot${cls.slice(2)}">\n\n${html}\n\n</div>`
    return `${slide.slice(0, from)}${/(?:^|\n)[ \t]*\n$|^$/.test(slide.slice(0, from)) ? '' : '\n'}${wrapped}${/^\n[ \t]*\S/.test(slide.slice(to)) ? '\n' : ''}${slide.slice(to)}`
  })
  return { ...result, slide: setRule(result.slide, `slot${result.cls.slice(2)}`, slot) }
}

/** Put a detached object back into the text. */
export function reattach(slide: string, cls: string): string {
  const o = getObjects(slide).find((x) => x.cls === cls)
  if (!o?.slot) return slide
  const content = objectContent(slide, o)
  const px = (v?: string) => (v?.endsWith('px') ? parseFloat(v) : 0)
  const source = typeof content === 'string' ? content : `![w:${px(o.style.width)} h:${px(o.style.height)}](<${content.src}>)`
  return dropRules(slide.slice(0, o.slot[0]) + source + slide.slice(o.slot[1]), cls)
}

function dropRules(slide: string, cls: string): string {
  return setRule(setRule(trimLines(slide.replace(boxReset(cls), '')), cls, null), `slot${cls.slice(2)}`, null)
}

/** Lock an object in place (as columns are), or release it. */
export function setLocked(slide: string, cls: string, locked: boolean): string {
  return slide.replace(new RegExp(`^(<(?:div|img) class="${cls})(?: col)?"`, 'm'), (_, tag) => `${tag}${locked ? ' col' : ''}"`)
}

export function removeObject(slide: string, cls: string): string {
  const o = getObjects(slide).find((x) => x.cls === cls)
  if (!o) return slide
  const [from, to] = o.slot ?? [o.from, o.to]
  const next = dropRules(`${trimLines(slide.slice(0, from))}\n\n${trimLines(slide.slice(to))}`, cls)
  if (getObjects(next).some((x) => x.tag === 'div')) return next
  return trimLines(next.replace(OLD_RESET, '').replace(/<style scoped>\s*<\/style>/, ''))
}

/** Source of an object without its wrapper, for copy and duplicate. */
export function objectContent(slide: string, o: SlideObject): string | { src: string } {
  const html = slide.slice(o.from, o.to)
  if (o.tag === 'img') return { src: /\bsrc="([^"]*)"/.exec(html)?.[1] ?? '' }
  return trimLines(html.replace(/^<div[^>]*>/, '').replace(/<\/div>$/, ''))
}

/** Show another file in an image object. */
export function setImage(slide: string, cls: string, src: string): string {
  const o = getObjects(slide).find((x) => x.cls === cls && x.tag === 'img')
  if (!o) return slide
  return slide.slice(0, o.from) + slide.slice(o.from, o.to).replace(/\bsrc="[^"]*"/, () => `src="${src.replace(/"/g, '&quot;')}"`) + slide.slice(o.to)
}

/** Move an object to the front or back by changing its source order. */
export function reorderObject(slide: string, cls: string, front: boolean): string {
  const all = getObjects(slide)
  const o = all.find((x) => x.cls === cls)
  // Slots keep their place in the text, so stacking is set by style instead.
  if (o && all.some((x) => x.slot || x.style['z-index'])) {
    const z = (x: SlideObject) => parseInt(x.style['z-index']) || 0
    if (front) return setRule(slide, cls, { ...o.style, 'z-index': String(Math.max(...all.map(z)) + 1) })
    return all.reduce((s, x) => setRule(s, x.cls, { ...x.style, 'z-index': x === o ? '0' : String(z(x) + 1) }), slide)
  }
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

// ---- Moving content -----------------------------------------------------

/** Bullet of a list ending `text`, looking back from its last line to the item it belongs to. */
function lastBullet(text: string): string {
  const lines = text.trimEnd().split('\n')
  for (let i = lines.length - 1; i >= 0; i--) if (/^\S/.test(lines[i])) return ITEM.exec(lines[i])?.[2] ?? ''
  return ''
}

/** Join two pieces of a slide as separate blocks. */
function joinBlocks(left: string, right: string): string {
  const a = left.replace(/(?:\n[ \t]*)+$/, '')
  let b = right.replace(/^(?:[ \t]*\n)+/, '')
  if (!a.trim() || !b) return a.trim() ? `${a}\n` : left + b
  // Neighbouring lists with one bullet character would merge into a single,
  // loosely spaced list. Another character keeps them apart. (`*` is avoided:
  // Marp animates it.)
  const bullet = lastBullet(a)
  if (/^[-+]$/.test(bullet) && ITEM.exec(b.split('\n', 1)[0])?.[2] === bullet) {
    const lines = b.split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (/^\S/.test(lines[i]) && !lines[i].startsWith(`${bullet} `)) break
      if (lines[i].startsWith(bullet)) lines[i] = (bullet === '-' ? '+' : '-') + lines[i].slice(1)
    }
    b = lines.join('\n')
  }
  return `${a}\n\n${b}`
}

export const cutBlock = (text: string, [a, b]: [number, number]) => joinBlocks(text.slice(0, a), text.slice(b))

/** Move a run of blocks to `at`, the edge of another block. */
export function moveBlock(text: string, [a, b]: [number, number], at: number): string {
  if (at >= a && at <= b) return text
  const body = text.slice(a, b)
  const parts = at < a ? [text.slice(0, at), body, text.slice(at, a), text.slice(b)] : [text.slice(0, a), text.slice(b, at), body, text.slice(at)]
  return parts.filter((p, i) => i === 0 || p.trim()).reduce(joinBlocks)
}

/** Last block moving along with block `i`: a heading takes everything below it. */
export function sectionEnd(blocks: Block[], i: number): number {
  const { level, group } = blocks[i]
  let end = i
  for (let j = i + 1; level && j < blocks.length; j++) {
    if (blocks[j].group !== group) continue // inside a box between them
    if (blocks[j].level && blocks[j].level <= level) break
    end = j
  }
  return end
}

/** Whether content of `level` fits before `blocks[gap]` of a container without changing what belongs to which heading. */
export function canDrop(blocks: Block[], gap: number, level: number): boolean {
  const next = blocks[gap]
  if (!next) return true
  // Nothing goes above the leading title, except a heading of its rank.
  if (gap === 0 && next.level) return level > 0 && level <= next.level
  // A heading in the middle of a section would take over the rest of it.
  return level === 0 || (next.level > 0 && next.level <= level)
}

/** Keep ordered lists counting up after items moved. */
export function renumber(text: string): string {
  const lines = text.split('\n')
  let groups: { indent: number; at: number[] }[] = []
  const done: number[][] = []
  const close = (indent: number) => {
    done.push(...groups.filter((g) => g.indent > indent).map((g) => g.at))
    groups = groups.filter((g) => g.indent <= indent)
  }
  let fence = false
  lines.forEach((line, i) => {
    if (/^[ \t]*(?:```|~~~)/.test(line)) fence = !fence
    if (fence || !line.trim()) return
    const m = ITEM.exec(line)
    const indent = /^[ \t]*/.exec(line)![0].length
    close(m ? indent : indent - 1)
    if (!m) return
    const same = groups.find((g) => g.indent === indent)
    if (!/^\d/.test(m[2])) return close(indent - 1)
    if (same) same.at.push(i)
    else groups.push({ indent, at: [i] })
  })
  close(-1)
  for (const at of done) {
    const numbers = at.map((i) => parseInt(ITEM.exec(lines[i])![2]))
    if (numbers.every((n) => n === numbers[0])) continue // the "1. 1. 1." style
    const first = Math.min(...numbers)
    at.forEach((i, k) => {
      const next = String(first + k)
      // A wider marker would need its children re-indented; Markdown counts on by itself.
      if (next.length === String(numbers[k]).length) lines[i] = lines[i].replace(/\d+/, next)
    })
  }
  return lines.join('\n')
}

/** Rewrite an item for another place: indentation and marker follow the target. */
function fitItem(item: string, target: string): string {
  const from = ITEM.exec(item)!
  const to = ITEM.exec(target)!
  // Between ordered lists keep the number, so the list's lowest one survives for renumbering.
  const marker = /^\d/.test(from[2]) && /^\d/.test(to[2]) ? parseInt(from[2]) + to[2].slice(-1) : to[2]
  const shift = to[1].length - from[1].length + marker.length - from[2].length
  const [head, ...rest] = item.split('\n')
  return [
    to[1] + marker + head.slice(from[1].length + from[2].length),
    ...rest.map((l) => (!l.trim() ? l : shift > 0 ? ' '.repeat(shift) + l : l.slice(Math.min(-shift, /^[ \t]*/.exec(l)![0].length)))),
  ].join('\n')
}

const cutLines = (text: string, [a, b]: [number, number]) => {
  const left = text.slice(0, a)
  const right = text.slice(b).replace(/^\n/, '')
  return /^$|(?:^|\n)[ \t]*\n$/.test(left) ? left + right.replace(/^(?:[ \t]*\n)+/, '') : left + right
}

/** Whether the siblings around an item are separated by blank lines. */
function isLoose(text: string, [a, b]: [number, number]): boolean {
  const [, indent, marker] = ITEM.exec(text.slice(a, b))!
  // Another kind of marker belongs to a different list.
  const sibling = (line = '') => {
    const m = ITEM.exec(line)
    return m?.[1] === indent && m[2].slice(-1) === marker.slice(-1)
  }
  const after = /^\n[ \t]*\n(.*)/.exec(text.slice(b))
  if (after && sibling(after[1])) return true
  const before = text.slice(0, a)
  if (!/\n[ \t]*\n$/.test(before)) return false
  const lines = before.trimEnd().split('\n').reverse()
  const line = lines.find((l) => l.trim() && /^[ \t]*/.exec(l)![0].length <= indent.length)
  return sibling(line)
}

/** Move an item beside another, or (`child`) under one that has no children yet. */
export function moveItem(text: string, item: [number, number], target: [number, number], side: 'before' | 'after' | 'child'): string {
  if (target[0] >= item[0] && target[1] <= item[1]) return text
  // The next item takes over the number, so a list whose first item leaves still
  // starts the same. (One starting at 2 would not even parse below its parent.)
  const own = ITEM.exec(text.slice(...item))!
  const next = /^\n\s*?([^\n]*\S[^\n]*)/.exec(text.slice(item[1]))
  const heir = next && ITEM.exec(next[1])
  if (heir && /^\d/.test(own[2]) && heir[1] === own[1] && heir[2].length === own[2].length && heir[2].slice(-1) === own[2].slice(-1)) {
    const mine = item[0] + own[1].length
    const its = item[1] + next[0].length - next[1].length + heir[1].length
    const n = own[2].length
    text = text.slice(0, mine) + heir[2] + text.slice(mine + n, its) + own[2] + text.slice(its + n)
  }
  const moving = text.slice(...item)
  const near = text.slice(...target)
  let model = near
  if (side === 'child') {
    const parent = ITEM.exec(near)!
    model = ' '.repeat(parent[1].length + parent[2].length + 1) + ITEM.exec(moving)![2]
  }
  // The first child starts its list at 1.
  const first = (s: string) => (side === 'child' ? s.replace(/^(\s*)\d+/, (m, pad: string) => (m.length === pad.length + 1 ? `${pad}1` : m)) : s)
  const body = first(fitItem(moving, model))
  const at = side === 'before' ? target[0] : target[1]
  const gap = side !== 'child' && isLoose(text, target) ? '\n\n' : '\n'
  const insert = (t: string) => t.slice(0, at) + (side === 'before' ? body + gap : gap + body) + t.slice(at)
  return at <= item[0] ? insert(cutLines(text, item)) : cutLines(insert(text), item)
}

/** Move a block or list item to the end of another slide's flowing content. */
export function moveToSlide(deck: Deck, from: number, range: [number, number], isItem: boolean, to: number): string {
  // A heading that divides slides would split the target slide in two.
  if (!isItem && deck.dividers.some((n) => new RegExp(`^#{${n}}(?:[ \\t]|$)`, 'm').test(deck.text.slice(...range)))) return deck.text
  const base = deck.slides[from].from + /^(?:[ \t]*\n)*/.exec(deck.text.slice(deck.slides[from].from, deck.slides[from].to))![0].length
  const local: [number, number] = [range[0] - base, range[1] - base]
  return withSlides(deck, (parts) => {
    const next = [...parts]
    const src = parts[from]
    const raw = src.slice(...local)
    let body = isItem ? fitItem(raw, (lastBullet(flowOf(parts[to])[0]) || ITEM.exec(raw)![2]) + ' ') : raw
    next[from] = isItem ? renumber(cutLines(src, local)) : cutBlock(src, local)
    // Styles are scoped to a slide, so their rules move along. Boxes are renamed
    // where the target slide already uses the name.
    const rules = getRules(src)
    const boxes = [...new Set([...body.matchAll(/class="mp(\d+)/g)].map((m) => m[1]))]
    const taken = new Set([...`${parts[to]}\n${src}`.matchAll(/\bmp(\d+)\b/g)].map((m) => +m[1]))
    const names = new Map(boxes.map((n) => {
      let k = 1
      while (taken.has(k)) k++
      taken.add(k)
      return [n, String(k)]
    }))
    body = body.replace(/(class="(?:mp|slot))(\d+)/g, (all, pre, n) => (names.has(n) ? pre + names.get(n) : all))
    let dest = insertFlow(parts[to], body, isItem)
    for (const [n, k] of names) {
      if (rules[`mp${n}`]) dest = setRule(dest, `mp${k}`, rules[`mp${n}`])
      if (rules[`slot${n}`]) dest = setRule(dest, `slot${k}`, rules[`slot${n}`])
      if (src.includes(boxReset(`mp${n}`))) dest = dest.replace(ruleRe(`mp${k}`), (rule) => rule + boxReset(`mp${k}`))
      next[from] = dropRules(next[from], `mp${n}`)
    }
    for (const [, cls] of body.matchAll(/class="((?:fg|fs)-[\w-]+)"/g))
      if (rules[cls] && !getRules(dest)[cls]) dest = setRule(dest, cls, rules[cls])
    next[to] = dest
    return next
  })
}

/** Split a slide into flowing content, and positioned objects, scoped styles and notes. */
function flowOf(slide: string): [string, string] {
  // Detached blocks still belong to the text.
  let text = slide
  for (const { slot } of getObjects(slide)) if (slot) text = text.slice(0, slot[0]) + 'x'.repeat(slot[1] - slot[0]) + text.slice(slot[1])
  const at = text.search(/^(?:<div class="mp|<img class="mp|<style scoped|<!--(?!\s*_?\w+\s*:))/m)
  return at < 0 ? [slide.trimEnd(), ''] : [slide.slice(0, at).trimEnd(), slide.slice(at)]
}

/** Add to the end of the flowing content; an item joins a list that is there. */
export function insertFlow(slide: string, md: string, isItem = false): string {
  const [flow, rest] = flowOf(slide)
  const body = isItem && lastBullet(flow) ? `${flow}\n${md}` : joinBlocks(flow, md).trimEnd()
  return rest ? `${body}\n\n${rest}` : body
}

// ---- Formulas -----------------------------------------------------------

export const displayMath = (tex: string) => `$$\n${tex.trim().replace(/\n\s*\n/g, '\n')}\n$$`

/** `$…$` on one line, and without `|`, which would end a table cell. */
export const inlineMath = (tex: string) =>
  `$${tex.trim().replace(/\s*\n\s*/g, ' ').replace(/\\\|/g, '\\Vert ').replace(/\|/g, '\\vert ').replace(/ {2,}/g, ' ').trim()}$`

/** Put a formula between two pieces of text. A digit right after `$` would keep it from parsing. */
export const spliceMath = (before: string, tex: string, after: string) =>
  tex.trim() ? before + inlineMath(tex) + (/^\d/.test(after) ? ' ' : '') + after : before + after

/** Range of the `n`th inline formula in `source`, given the TeX of the first n + 1. */
export function findMath(source: string, texs: string[]): [number, number] | null {
  // Blank out code spans and escaped dollars, which may look the same.
  const text = source.replace(/(`+)[\s\S]*?\1|\\\$/g, (m) => ' '.repeat(m.length))
  let range: [number, number] | null = null
  for (const tex of texs) {
    const at = text.indexOf(`$${tex}$`, range?.[1] ?? 0)
    if (at < 0) return null
    range = [at, at + tex.length + 2]
  }
  return range
}
