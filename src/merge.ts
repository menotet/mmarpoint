// Three-way merge of the deck with changes made by another program.
import { diff } from '@codemirror/merge'

interface Hunk {
  from: number
  to: number
  lines: string[]
}

/** Changed line ranges turning `a` into `b`: each distinct line becomes one character to compare. */
function hunks(a: string[], b: string[]): Hunk[] {
  const codes = new Map<string, string>()
  const encode = (lines: string[]) =>
    lines.map((l) => {
      let c = codes.get(l)
      if (!c) {
        const n = 0x100 + codes.size
        c = String.fromCharCode(n < 0xd800 ? n : n + 0x800) // skip surrogates
        codes.set(l, c)
      }
      return c
    }).join('')
  return diff(encode(a), encode(b)).map((c) => ({ from: c.fromA, to: c.toA, lines: b.slice(c.fromB, c.toB) }))
}

export interface Merged {
  /** The result, with `mine` or `theirs` winning where both changed the same lines. */
  mine: string
  theirs: string
  conflict: boolean
}

export function merge3(base: string, mine: string, theirs: string): Merged {
  if (mine === base || mine === theirs) return { mine: theirs, theirs, conflict: false }
  if (theirs === base) return { mine, theirs: mine, conflict: false }
  const lines = base.split('\n')
  const a = hunks(lines, mine.split('\n'))
  const b = hunks(lines, theirs.split('\n'))
  const out = { mine: [] as string[], theirs: [] as string[] }
  let conflict = false
  let pos = 0
  while (a.length || b.length) {
    // Collect a run of hunks from both sides that overlap each other.
    const from = Math.min(a[0]?.from ?? Infinity, b[0]?.from ?? Infinity)
    let to = from
    const run = { a: [] as Hunk[], b: [] as Hunk[] }
    const take = (list: Hunk[], into: Hunk[]) => {
      const h = list[0]
      if (!h || !(h.from < to || h.from === from)) return false
      into.push(list.shift()!)
      to = Math.max(to, h.to)
      return true
    }
    while (take(a, run.a) || take(b, run.b));
    const keep = lines.slice(pos, from)
    const side = (list: Hunk[]) => {
      const result: string[] = []
      let at = from
      for (const h of list) {
        result.push(...lines.slice(at, h.from), ...h.lines)
        at = h.to
      }
      return [...result, ...lines.slice(at, to)]
    }
    const [x, y] = [side(run.a), side(run.b)]
    let result: [string[], string[]]
    if (!run.b.length) result = [x, x]
    else if (!run.a.length || x.join('\n') === y.join('\n')) result = [y, y]
    else if (from === to) result = [[...x, ...y], [...x, ...y]] // both only added lines
    else {
      conflict = true
      result = [x, y]
    }
    out.mine.push(...keep, ...result[0])
    out.theirs.push(...keep, ...result[1])
    pos = to
  }
  const rest = lines.slice(pos)
  return { mine: [...out.mine, ...rest].join('\n'), theirs: [...out.theirs, ...rest].join('\n'), conflict }
}
