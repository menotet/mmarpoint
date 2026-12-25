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

const move = (text: string, a: number, b: number, side: 'before' | 'after' | 'child') => {
  const { items } = r.render(text).slides[0]
  return d.renumber(d.moveItem(text, items[a], items[b], side))
}

test('moving list items', () => {
  expect(move('- a\n- b\n- c\n', 0, 2, 'after')).toBe('- b\n- c\n- a\n')
  expect(move('- a\n- b\n- c\n', 2, 0, 'before')).toBe('- c\n- a\n- b\n')
  expect(move('1. a\n2. b\n3. c\n\nend', 0, 1, 'after')).toBe('1. b\n2. a\n3. c\n\nend')
  expect(move('- a\n  - a1\n- b\n', 1, 2, 'child')).toBe('- a\n- b\n  - a1\n')
  expect(move('- a\n  - x\n\n1. n\n', 0, 2, 'after')).toBe('1. n\n1. a\n   - x\n')
  expect(move('- a\n\n- b\n\n- c\n', 0, 2, 'after')).toBe('- b\n\n- c\n\n- a\n')
})

test('a heading that divides slides is not moved into another slide', () => {
  const deck = r.render('---\nheadingDivider: 2\n---\n## A\n\nx\n\n## B\n')
  expect(d.moveToSlide(deck, 0, [deck.slides[0].blocks[0].from, deck.slides[0].blocks[1].to], false, 1)).toBe(deck.text)
})

test('moving to another slide keeps colours', () => {
  const deck = r.render('- <span class="fg-f00">a</span>\n- b\n\n<style scoped>\n.fg-f00 { color: #f00; }\n</style>\n\n---\n\n- c\n\n<!-- memo -->')
  const next = r.render(d.moveToSlide(deck, 0, deck.slides[0].items[0], true, 1))
  expect(d.slideSource(next, 0).startsWith('- b\n')).toBe(true)
  expect(d.slideSource(next, 1)).toContain('- c\n- <span class="fg-f00">a</span>')
  expect(d.getRules(d.slideSource(next, 1))['fg-f00']).toEqual({ color: '#f00' })
  expect(next.slides[1].notes).toEqual(['memo'])
})

test('formulas', () => {
  expect(d.displayMath(' a\n\nb ')).toBe('$$\na\nb\n$$')
  expect(d.spliceMath('x ', '|a|\n+ \\|b\\|', '2')).toBe('x $\\vert a\\vert + \\Vert b\\Vert$ 2')
  expect(d.spliceMath('x', ' ', 'y')).toBe('xy')
  const source = '`$x$` \\$x$ $x$ and $y$ $x$'
  expect(d.findMath(source, ['x'])).toEqual([11, 14])
  expect(source.slice(...d.findMath(source, ['x', 'y', 'x'])!)).toBe('$x$')
  expect(d.findMath(source, ['x', 'y', 'x'])).toEqual([source.length - 3, source.length])
  expect(d.findMath(source, ['z'])).toBeNull()
  // The cell keeps its formula, and the table its columns.
  expect(r.render(`| a | b |\n|---|---|\n| ${d.inlineMath('|x|')} | 2 |`).slides[0].html.match(/<td/g)).toHaveLength(2)
  const html = r.render('t $a<b$\n\n$$\nx\n$$\n\n- i\n\n  $$\n  y\n  $$').slides[0].html
  expect(html).toContain('data-mm-tex="a&lt;b"')
  expect(html).toContain('data-mm-tex="x" data-mm-b="1"')
  expect(html).not.toContain('undefined')
})

test('formula preview reports errors', () => {
  for (const head of ['', '---\nmath: katex\n---\n']) {
    expect(r.math('\\frac{1}{2}', true, head).error).toBe(false)
    expect(r.math('\\frac{1}{', true, head).error).toBe(true)
    expect(r.math('\\nosuch', false, head).error).toBe(true)
    expect(r.math('\\color{red}x', false, head).error).toBe(false)
  }
})

test('detaching keeps order, structure and the other blocks', () => {
  const t = '# A\n\npara\n\n![w:100](<図 1.png>)\n\n- l\n\n<!-- memo -->'
  const edit = (slide: string, n: number) => {
    const b = r.render(slide).slides[0].blocks[n]
    return d.detach(slide, [b.from, b.to], { left: '5px' }, { height: '40px' }, { width: '100px' })
  }
  const one = edit(t, 1)
  expect(one.slide).toContain('# A\n\n<div class="slot1">\n\n<div class="mp1">\n\npara\n\n</div>\n\n</div>\n\n![w:100]')
  const two = edit(one.slide, 2)
  expect(two.slide).toContain('<img class="mp2" src="図 1.png">')
  const objects = d.getObjects(two.slide)
  expect(objects.map((o) => [o.cls, !!o.slot, o.style.width])).toEqual([['mp1', true, undefined], ['mp2', true, '100px']])
  // The text around a detached block is still one text, headed by A.
  const { blocks } = r.render(two.slide).slides[0]
  expect(blocks.map((b) => b.group === blocks[0].group)).toEqual([true, false, true])
  expect(d.sectionEnd(blocks, 0)).toBe(2)
  // New content goes to the end of the text, not into a slot.
  expect(d.insertFlow(two.slide, 'new')).toContain('- l\n\nnew\n\n<')
  expect(d.reattach(d.reattach(two.slide, 'mp2'), 'mp1')).toBe(t.replace('w:100', 'w:100 h:0'))
  expect(d.removeObject(d.removeObject(two.slide, 'mp2'), 'mp1')).toBe('# A\n\n- l\n\n<!-- memo -->')
  const back = d.reorderObject(two.slide, 'mp2', false)
  expect(d.getObjects(back).map((o) => o.style['z-index'])).toEqual(['1', '0'])
})

test('a section with detached blocks moves to another slide with its styles', () => {
  const a = d.detach('## S\n\np\n\nq', [6, 7], { left: '5px' }, { height: '40px' }, {}).slide
  const deck = r.render(`# T\n\n${a}\n\n---\n\n${d.addObject('# U', { left: '1px' }, 'x').slide}`)
  const { blocks } = deck.slides[0]
  const next = r.render(d.moveToSlide(deck, 0, [blocks[1].from, blocks[d.sectionEnd(blocks, 1)].to], false, 1))
  expect(d.slideSource(next, 0)).toBe('# T')
  const objects = d.getObjects(d.slideSource(next, 1))
  expect(objects.map((o) => [o.cls, !!o.slot, o.style.left])).toEqual([['mp2', true, '5px'], ['mp1', false, '1px']])
  expect(d.getRules(d.slideSource(next, 1)).slot2).toEqual({ height: '40px' })
})

test('locking', () => {
  const { slide } = d.addObject('', { left: '1px' }, 'x')
  const locked = d.setLocked(slide, 'mp1', true)
  expect(d.getObjects(locked)[0].locked).toBe(true)
  expect(d.setLocked(locked, 'mp1', false)).toBe(slide)
})
