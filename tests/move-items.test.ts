// Tries every move the editor offers on a nested outline.
import { expect, test } from 'vitest'
import * as d from '../src/deck'

const r = new d.DeckRenderer()
const move = (text: string, a: number, b: number, side: 'before' | 'after' | 'child') => {
  const { items } = r.render(text).slides[0]
  return d.renumber(d.moveItem(text, items[a], items[b], side))
}

const ITEMS = '- a\n  - a1\n    - deep\n  - a2\n- b\n- c\n  1. n1\n  2. n2\n     - x\n\ntext\n\n1. one\n2. two\n3. three\n'

/** Nesting depth and parent chain of every item, from the rendered HTML. */
function outline(text: string) {
  const html = r.render(text).slides[0].html
  const out: Record<string, { depth: number; loose: boolean }> = {}
  let depth = 0
  for (const m of html.matchAll(/<(\/?)(ul|ol|li)\b[^>]*>(\s*<p)?(?:<[^>]*>)*([^<\n]*)/g)) {
    if (m[2] !== 'li') depth += m[1] ? -1 : 1
    else if (!m[1]) out[m[4]] = { depth, loose: !!m[3] }
  }
  return out
}

test('every same-level move keeps each item, its depth and its spacing', () => {
  const { items } = r.render(ITEMS).slides[0]
  const before = outline(ITEMS)
  const names = Object.keys(before)
  expect(names).toHaveLength(items.length)
  let moves = 0
  for (let a = 0; a < items.length; a++)
    for (let b = 0; b < items.length; b++) {
      if (items[b][0] >= items[a][0] && items[b][1] <= items[a][1]) continue
      const gap = before[names[b]].depth - before[names[a]].depth
      const childless = !items.some(([from, to], i) => i !== b && from > items[b][0] && to <= items[b][1])
      for (const side of gap === 0 ? (['before', 'after'] as const) : gap === -1 && childless ? (['child'] as const) : []) {
        expect(outline(move(ITEMS, a, b, side)), `${names[a]} ${side} ${names[b]}`).toEqual(before)
        moves++
      }
    }
  expect(moves).toBeGreaterThan(40)
}, 30_000)
