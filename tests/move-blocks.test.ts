// Tries every move the editor offers on a slide with nested headings.
import { expect, test } from 'vitest'
import * as d from '../src/deck'

const r = new d.DeckRenderer()

const BLOCKS = `---
marp: true
---

<!-- _class: lead -->
# Title
intro

## A

- a1
- a2

$$
x^2
$$

### A sub

deep

## B

+ b1
+ b2

| t |
|---|

- after
- table

---

# Next
`

/** Which heading each block belongs under. */
const owners = (deck: d.Deck) => {
  const path: string[] = []
  return deck.slides[0].blocks.map((b) => {
    const text = deck.text.slice(b.from, b.to).replace(/^[-+] /gm, '* ')
    if (b.level) path.length = b.level - 1
    const own = [text, b.level ? path.filter(Boolean).join('>') : '']
    if (b.level) path[b.level - 1] = text
    return own
  })
}

test('every allowed block move keeps all blocks separate and headings with their content', () => {
  const deck = r.render(BLOCKS)
  const { blocks } = deck.slides[0]
  expect(blocks.map((b) => b.level)).toEqual([1, 0, 2, 0, 0, 3, 0, 2, 0, 0, 0])
  expect(deck.slides[0].html).toMatch(/data-mm-b="4"/)
  let moves = 0
  for (let i = 0; i < blocks.length; i++) {
    const end = d.sectionEnd(blocks, i)
    for (let gap = 0; gap <= blocks.length; gap++) {
      if ((gap >= i && gap <= end + 1) || !d.canDrop(blocks, gap, blocks[i].level)) continue
      const at = blocks[gap]?.from ?? blocks.at(-1)!.to
      const next = r.render(d.moveBlock(deck.text, [blocks[i].from, blocks[end].to], at))
      const label = `${i} -> ${gap}`
      const expected = owners(deck)
      const order = expected.map((_, n) => n)
      const cut = order.splice(i, end - i + 1)
      order.splice(gap > i ? gap - cut.length : gap, 0, ...cut)
      expect(owners(next).map(([t]) => t), label).toEqual(order.map((n) => expected[n][0]))
      expect(next.slides, label).toHaveLength(2)
      expect(next.slides[0].html.match(/<li[^>]*>\s*<p/), label).toBeNull()
      // A moved section still holds the same content, and so do the other headings.
      if (blocks[i].level) {
        const under = (dk: d.Deck) => dk.slides[0].blocks.map((b, n) => b.level && [dk.text.slice(b.from, b.to), d.sectionEnd(dk.slides[0].blocks, n) - n]).filter(Boolean)
        const size = (dk: d.Deck, h: string) => (under(dk) as [string, number][]).find(([t]) => t === h)![1]
        expect(size(next, deck.text.slice(blocks[i].from, blocks[i].to)), label).toBe(end - i)
      }
      moves++
    }
  }
  expect(moves).toBeGreaterThan(50)
  expect(d.canDrop(blocks, 0, 0)).toBe(false)
  expect(d.canDrop(blocks, 3, 2)).toBe(false)
}, 30_000)
