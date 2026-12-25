// contenteditable DOM -> inline Markdown.
import type { EditKind } from './deck'

const PUNCT = /[\p{P}\p{S}]/u
const SPACE = /\s/

const escapeText = (s: string) =>
  s
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/[\\`*[\]$]/g, '\\$&')
    .replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, (m) => m.replace('_', '\\_'))
    .replace(/~~/g, '\\~\\~')
    .replace(/<(?=[a-z/!?])/gi, '\\<')
    .replace(/&(?=#?\w+;)/g, '\\&')

const codeSpan = (s: string) => {
  const fence = '`'.repeat(Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length)) + 1)
  const pad = /^`|`$/.test(s) ? ' ' : ''
  return s ? fence + pad + s + pad + fence : ''
}

const MARKS: Record<string, [string, string]> = {
  STRONG: ['**', 'strong'], B: ['**', 'strong'], EM: ['*', 'em'], I: ['*', 'em'],
  S: ['~~', 's'], DEL: ['~~', 's'], STRIKE: ['~~', 's'],
}
const HTML_TAGS = new Set(['U', 'MARK', 'SUB', 'SUP', 'KBD', 'SMALL', 'SPAN'])

// Emphasis becomes a placeholder first: whether `**` works depends on the
// characters around it, which are only known once the whole line is assembled.
const OPEN = '\ue000'
const CLOSE = '\ue001'
const order = Object.values(MARKS).map(([m]) => m).filter((m, i, a) => a.indexOf(m) === i)

function walk(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(node.nodeValue ?? '').replace(/\n/g, ' ')
  if (!(node instanceof Element)) return ''
  const tag = node.tagName
  const tex = node.getAttribute('data-mm-tex')
  if (tex !== null) return `$${tex}$`
  if (tag === 'BR') return '\n'
  if (tag === 'IMG') return node.hasAttribute('data-marp-twemoji') ? (node.getAttribute('alt') ?? '') : `![](${node.getAttribute('src')})`
  if (tag === 'CODE') return codeSpan(node.textContent ?? '')
  const inner = [...node.childNodes].map(walk).join('')
  if (tag === 'DIV' || tag === 'P') return `\n${inner}`
  if (tag === 'A') {
    const href = node.getAttribute('href') ?? ''
    return node.textContent === href ? href : `[${inner}](${/[\s()]/.test(href) ? `<${href}>` : href})`
  }
  if (!inner.trim()) return inner
  const mark = MARKS[tag]
  if (mark) {
    const id = order.indexOf(mark[0])
    const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!
    return lead + body.split('\n').map((l) => (l ? OPEN + id + l + CLOSE + id : l)).join('\n') + trail
  }
  if (HTML_TAGS.has(tag)) {
    const cls = node.getAttribute('class')
    if (tag === 'SPAN' && !cls) return inner
    const name = tag.toLowerCase()
    return `<${name}${cls ? ` class="${cls}"` : ''}>${inner}</${name}>`
  }
  return inner
}

/** Use `**` where CommonMark accepts it, else the HTML tag (common in Japanese: `「強調」です`). */
function resolveMarks(s: string): string {
  // `**a****b**` does not parse; adjacent equal marks are one mark.
  s = s.replace(/\ue001(\d)\ue000\1/g, '')
  const plain = s.replace(/[\ue000\ue001]\d/g, '\u0000')
  const skip = (i: number, step: number) => {
    while (plain[i] === '\u0000') i += step
    return plain[i] ?? ' '
  }
  // Map positions between `s` (2 chars per marker) and `plain` (1 char).
  const pairs: { open: number; close: number; id: number; html: boolean }[] = []
  const stack: { at: number; p: number; id: number }[] = []
  let shift = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i] === OPEN) stack.push({ at: i, p: i - shift, id: +s[i + 1] })
    else if (s[i] === CLOSE) {
      const o = stack.pop()
      if (o) {
        const p = i - shift
        const before = skip(o.p - 1, -1)
        const first = skip(o.p + 1, 1)
        const last = skip(p - 1, -1)
        const after = skip(p + 1, 1)
        const flank = (inner: string, outer: string) => !PUNCT.test(inner) || SPACE.test(outer) || PUNCT.test(outer)
        const touching = plain[o.p - 1] === '\u0000' && s[o.at - 2] === CLOSE || s[i + 2] === OPEN
        pairs.push({ open: o.at, close: i, id: o.id, html: touching || !flank(first, before) || !flank(last, after) })
      }
    } else continue
    i++
    shift++
  }
  const at = new Map<number, string>()
  const tags = ['strong', 'em', 's']
  for (const p of pairs) {
    at.set(p.open, p.html ? `<${tags[p.id]}>` : order[p.id])
    at.set(p.close, p.html ? `</${tags[p.id]}>` : order[p.id])
  }
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === OPEN || s[i] === CLOSE) out += at.get(i++) ?? ''
    else out += s[i]
  }
  return out
}

const escapeLineStart = (l: string) =>
  l.replace(/^(\s*)(#{1,6}(?=\s|$)|>|[-+](?=\s|$)|-{2,}\s*$|=+\s*$|:?-+:?\s*\|)/, '$1\\$2').replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2')

export function toMarkdown(nodes: Iterable<Node>, kind: EditKind): string {
  const text = resolveMarks([...nodes].map(walk).join('')).replace(/^\n+|\s+$/g, '')
  if (kind === 'heading') return text.replace(/\n/g, '<br>').replace(/(\s)(#+)$/, '$1\\$2')
  if (kind === 'cell') return text.replace(/\n/g, '<br>').replace(/\\?\|/g, '\\|')
  if (!text) return ''
  // A blank line would end the paragraph.
  return text.split('\n').map((l) => escapeLineStart(l.trim()) || '<br>').join('\n')
}

/** Text of an element being edited as raw source. */
export function toPlain(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? ''
  if (node instanceof Element && node.tagName === 'BR') return '\n'
  return [...node.childNodes].map(toPlain).join('')
}

/** Wrap the selection in `make()`, or unwrap it when it is already inside a match. */
export function toggleMark(root: HTMLElement, match: (e: Element) => boolean, make: (() => HTMLElement) | null): void {
  const sel = getSelection()
  if (!sel?.rangeCount) return
  const range = sel.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return
  if (range.collapsed) {
    // Without a selection, format the whole block like a click on a text box does.
    range.selectNodeContents(root)
  }
  const unwrap = (e: Element) => e.replaceWith(...e.childNodes)
  const enclosing = (n: Node | null): Element | null => {
    for (; n && n !== root; n = n.parentNode) if (n instanceof Element && match(n)) return n
    return null
  }
  let outer = enclosing(range.commonAncestorContainer)
  if (!outer) {
    // Selecting exactly the marked element counts as being inside it.
    const inside = [...root.querySelectorAll('*')].filter((e) => match(e) && range.intersectsNode(e))
    if (inside.length === 1 && inside[0].textContent === range.toString()) outer = inside[0]
  }
  const start = document.createElement('i')
  const end = document.createElement('i')
  const wasOn = !!outer
  const body = range.extractContents()
  body.querySelectorAll('*').forEach((e) => !e.closest('[data-mm-tex]') && match(e) && unwrap(e))
  let content: Node[] = [...body.childNodes]
  if (make && !(wasOn && !make().className)) {
    const w = make()
    w.append(...content)
    content = [w]
  }
  range.insertNode(end)
  range.insertNode(start)
  if (outer && outer.isConnected && outer.contains(start)) {
    // Split the enclosing mark around the selection.
    const tail = document.createRange()
    tail.setStartAfter(end)
    tail.setEndAfter(outer)
    const after = tail.extractContents()
    outer.after(start, end, after)
  }
  start.after(...content)
  const next = document.createRange()
  next.setStartAfter(start)
  next.setEndBefore(end)
  sel.removeAllRanges()
  sel.addRange(next)
  start.remove()
  end.remove()
  root.querySelectorAll('*').forEach((e) => {
    if (e.tagName !== 'BR' && e.tagName !== 'IMG' && !e.textContent && !e.closest('[data-mm-tex]') && !e.querySelector('img,br,[data-mm-tex]')) e.remove()
  })
}
