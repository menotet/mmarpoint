import { expect, test } from 'vitest'
import { merge3 } from '../src/merge'

const base = '# A\n\none\n\ntwo\n\nthree\n'

test('changes to different lines are combined', () => {
  const r = merge3(base, base.replace('one', 'ONE'), base.replace('three', 'THREE\nfour'))
  expect(r).toMatchObject({ conflict: false, mine: '# A\n\nONE\n\ntwo\n\nTHREE\nfour\n' })
  expect(merge3(base, base.replace('one', '1'), base.replace('\n\ntwo', '')).mine).toBe('# A\n\n1\n\nthree\n')
})

test('one-sided and identical changes', () => {
  const x = base.replace('two', '2')
  expect(merge3(base, base, x)).toEqual({ mine: x, theirs: x, conflict: false })
  expect(merge3(base, x, base)).toEqual({ mine: x, theirs: x, conflict: false })
  expect(merge3(base, x, x).conflict).toBe(false)
  expect(merge3(base, `${x}end`, x).mine).toBe(`${x}end`)
})

test('only the lines changed by both sides are in conflict', () => {
  const r = merge3(base, base.replace('two', 'mine').replace('# A', '# B'), base.replace('two', 'theirs').replace('three', '3'))
  expect(r.conflict).toBe(true)
  expect(r.mine).toBe('# B\n\none\n\nmine\n\n3\n')
  expect(r.theirs).toBe('# B\n\none\n\ntheirs\n\n3\n')
})

test('random edits of separate lines never lose anything', () => {
  let seed = 7
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  for (let k = 0; k < 400; k++) {
    const lines = Array.from({ length: 30 }, (_, i) => (rnd(4) ? `line ${i}` : ''))
    const mine = [...lines]
    const theirs = [...lines]
    const both = [...lines]
    for (let i = 0; i < 30; i += 3) {
      const side = [mine, theirs][rnd(2)]
      if (rnd(2)) side[i] = both[i] = `edit ${k}-${i}`
    }
    const r = merge3(lines.join('\n'), mine.join('\n'), theirs.join('\n'))
    const edits = both.filter((l) => l.startsWith('edit'))
    for (const text of [r.mine, r.theirs]) if (!r.conflict) expect(text.split('\n').filter((l) => l.startsWith('edit'))).toEqual(edits)
    if (!r.conflict) expect(r.mine).toBe(r.theirs)
  }
})
