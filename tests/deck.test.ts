import { expect, test } from 'vitest'
import * as d from '../src/deck'

const r = new d.DeckRenderer()
const src = (deck: d.Deck, s: number) => deck.slides[s].edits.map((e) => [e.kind, deck.text.slice(e.from, e.to)])

const SAMPLE = `---
marp: true
theme: gaia
---

# Title <!-- fit -->

para one
line two

- a **b**
  - nested
- 
1. num

> quote

---

## Second

| x | y \\| z |
|---|---|
| 1 |  |

\`\`\`js
let a
let b
\`\`\`

***

Setext
===

loose

- one

- two
`

test('every editable maps to its exact source', () => {
  const deck = r.render(SAMPLE)
  expect(src(deck, 0)).toEqual([
    ['heading', 'Title <!-- fit -->'], ['p', 'para one\nline two'], ['li', 'a **b**'], ['li', 'nested'],
    ['li', ''], ['li', 'num'], ['p', 'quote'],
  ])
  expect(src(deck, 1)).toEqual([
    ['heading', 'Second'], ['cell', 'x'], ['cell', 'y \\| z'], ['cell', '1'], ['cell', ''], ['code', 'let a\nlet b'],
  ])
  expect(src(deck, 2)).toEqual([['heading', 'Setext'], ['p', 'loose'], ['li', 'one'], ['li', 'two']])
  for (const s of deck.slides) s.edits.forEach((_, i) => expect(s.html).toContain(`data-mm-e="${i}"`))
})

test('slide sources and lossless rejoin', () => {
  const deck = r.render(SAMPLE)
  expect(d.slideSource(deck, 1).startsWith('## Second')).toBe(true)
  const again = r.render(d.withSlides(deck, (p) => p))
  expect(again.slides.map((_, i) => d.slideSource(again, i))).toEqual(deck.slides.map((_, i) => d.slideSource(deck, i)))
  const swapped = r.render(d.withSlides(deck, ([a, b, c]) => [c, a, b]))
  expect(d.slideSource(swapped, 0).startsWith('Setext')).toBe(true)
  expect(d.getGlobal(swapped.text, 'theme')).toBe('gaia')
})

test('headingDivider decks do not gain blank slides', () => {
  const deck = r.render('---\nheadingDivider: 2\n---\n# A\n\n## B\n\n## C\n')
  expect(deck.slides).toHaveLength(3)
  const moved = r.render(d.withSlides(deck, ([a, b, c]) => [a, c, b]))
  expect(moved.slides.map((_, i) => d.slideSource(moved, i))).toEqual(['# A', '## C', '## B'])
})

test('no front matter, empty document, blank slides', () => {
  expect(r.render('').slides).toHaveLength(1)
  const deck = r.render('# A\n\n---\n\n---\n\n# C')
  expect(deck.slides.map((_, i) => d.slideSource(deck, i))).toEqual(['# A', '', '# C'])
  expect(d.replaceSlide(deck, 1, 'mid')).toBe('# A\n\n---\n\nmid\n\n---\n\n# C')
})

test('front matter and directives', () => {
  let t = d.setGlobal('# A', 'theme', 'gaia')
  expect(t).toBe('---\nmarp: true\ntheme: gaia\n---\n\n# A')
  t = d.setGlobal(t, 'header', 'a: "b"')
  expect(d.getGlobal(t, 'header')).toBe('a: "b"')
  expect(r.render(t).slides[0].html).toContain('a: &quot;b&quot;')
  expect(d.setGlobal(d.setGlobal(t, 'header', ''), 'theme', 'x')).toBe('---\nmarp: true\ntheme: x\n---\n\n# A')

  let s = d.setDirective('# A', 'class', 'lead')
  expect(s).toBe('<!-- _class: lead -->\n# A')
  s = d.setDirective(s, 'class', 'invert')
  expect(s).toBe('<!-- _class: invert -->\n# A')
  s = d.setDirective(s, 'backgroundColor', '#ff0000')
  expect(d.getDirective(s, 'backgroundColor')).toBe('#ff0000')
  expect(d.getDirective(s, 'class')).toBe('invert')
  expect(d.setDirective(d.setDirective(s, 'class', ''), 'backgroundColor', '')).toBe('# A')
  const multi = '<!--\n_class: lead\n_color: red\n-->\n# A'
  expect(d.getDirective(d.setDirective(multi, 'class', 'x'), 'color')).toBe('red')
  expect(d.getDirective(d.setDirective(multi, 'class', 'x'), 'class')).toBe('x')
})

test('notes', () => {
  const s = d.setNotes('<!-- _class: lead -->\n# A', [], 'hello --> x')
  const deck = r.render(s)
  expect(deck.slides[0].notes).toEqual(['hello → x'])
  const s2 = d.setNotes(s, deck.slides[0].notes, 'changed')
  expect(r.render(s2).slides[0].notes).toEqual(['changed'])
  expect(r.render(d.setNotes(s2, ['changed'], '')).slides[0].notes).toEqual([])
  expect(s2).toContain('_class: lead')
})

test('objects: add, restyle, reorder, remove', () => {
  const start = '# A\n\n<!-- memo -->'
  const a = d.addObject(start, { left: '10px', top: '20px' }, 'text **x**')
  const b = d.addObject(a.slide, { left: '5px' }, { src: 'images/a.png' })
  expect([a.cls, b.cls]).toEqual(['mp1', 'mp2'])
  expect(d.getObjects(b.slide).map((o) => [o.cls, o.tag, o.style.left])).toEqual([['mp1', 'div', '10px'], ['mp2', 'img', '5px']])
  const html = r.render(b.slide)
  expect(html.slides[0].html).toMatch(/<div class="mp1">/)
  expect(html.slides[0].html).toMatch(/<img class="mp2"/)
  expect(html.css).toContain('.mp1')
  expect(html.slides[0].notes).toEqual(['memo'])

  const front = d.reorderObject(b.slide, 'mp1', true)
  expect(d.getObjects(front).map((o) => o.cls)).toEqual(['mp2', 'mp1'])
  expect(d.getObjects(d.reorderObject(front, 'mp1', false)).map((o) => o.cls)).toEqual(['mp1', 'mp2'])
  expect(d.objectContent(front, d.getObjects(front)[1])).toBe('text **x**')

  expect(b.slide.match(/only-child/g)).toHaveLength(1)

  const moved = d.setRule(b.slide, 'mp1', { ...d.getRules(b.slide).mp1, left: '99px' })
  expect(d.getRules(moved).mp1.left).toBe('99px')
  expect(d.getRules(moved).mp2.left).toBe('5px')
  expect(d.removeObject(d.removeObject(moved, 'mp1'), 'mp2')).toBe(start)
})

test('tables', () => {
  const t = '| a | b |\n|---|---|\n| 1 | 2 |'
  expect(d.editTable(t, 2, 0, 'row').split('\n')).toHaveLength(4)
  expect(d.editTable(t, 0, 0, 'row').split('\n')[2]).toBe('|   |   |')
  expect(d.editTable(t, 2, 0, 'delcol')).toBe('| b |\n| --- |\n| 2 |')
  expect(r.render(d.editTable(t, 2, 1, 'col')).slides[0].edits).toHaveLength(6)
})

test('block markers', () => {
  expect(d.setMarker('- a', '# ')).toBe('# a')
  expect(d.setMarker('## a', '')).toBe('a')
  expect(d.setMarker('a', '1. ')).toBe('1. a')
  expect(d.setMarker('# ', '- ')).toBe('- ')
})

test('diff', () => {
  expect(d.diff('abcd', 'abXd')).toEqual({ from: 2, to: 3, insert: 'X' })
  expect(d.diff('aa', 'aaa')).toEqual({ from: 2, to: 2, insert: 'a' })
  expect(d.diff('a', 'a')).toBeNull()
})

test('empty headings and items are editable placeholders', () => {
  const deck = r.render('# \n\n<div class="mp1">\n\n- \n\n</div>')
  expect(src(deck, 0)).toEqual([['heading', ''], ['li', '']])
  expect(deck.slides[0].html.match(/data-mm-empty/g)).toHaveLength(2)
  expect(deck.slides[0].edits[0].from).toBe(2)
})
