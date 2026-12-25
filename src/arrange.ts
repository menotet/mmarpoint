// Lining up boxes. Pure geometry.
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export type Arrangement = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'hspace' | 'vspace'

export function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

/** New places for the boxes, in the same order. A single box lines up with `area`. */
export function arrange(boxes: Box[], how: Arrangement, area: Box): Box[] {
  const frame = boxes.length > 1 ? bounds(boxes) : area
  const horizontal = ['left', 'center', 'right', 'hspace'].includes(how)
  const [pos, size] = horizontal ? (['x', 'w'] as const) : (['y', 'h'] as const)
  if (how === 'hspace' || how === 'vspace') {
    if (boxes.length < 3) return boxes
    // The outermost stay; the gaps between neighbours become equal.
    const order = [...boxes].sort((a, b) => a[pos] - b[pos] || a[size] - b[size])
    const gap = (frame[size] - boxes.reduce((n, b) => n + b[size], 0)) / (boxes.length - 1)
    const at = new Map<Box, number>()
    let next = frame[pos]
    for (const b of order) {
      at.set(b, next)
      next += b[size] + gap
    }
    return boxes.map((b) => ({ ...b, [pos]: at.get(b)! }))
  }
  const share = how === 'left' || how === 'top' ? 0 : how === 'right' || how === 'bottom' ? 1 : 0.5
  return boxes.map((b) => ({ ...b, [pos]: frame[pos] + (frame[size] - b[size]) * share }))
}
