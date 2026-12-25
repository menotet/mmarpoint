// Finds content that does not fit on its slide, measured on the thumbnails.
export interface Overflow {
  side: 'top' | 'right' | 'bottom' | 'left'
  /** In slide pixels. */
  by: number
}

/** Line boxes are a little taller than what is drawn in them. */
const TOLERANCE = 4

/** The side where the slide in `view` overflows most, or null. */
export function overflowOf(view: Element, slideWidth: number): Overflow | null {
  const svg = view.querySelector('svg')
  const section = view.querySelector('section:not([data-marpit-advanced-background="background"],[data-marpit-advanced-background="pseudo"])')
  const k = (svg?.getBoundingClientRect().width ?? 0) / slideWidth
  if (!section || !k) return null
  const edge = section.getBoundingClientRect()
  const worst = { top: 0, right: 0, bottom: 0, left: 0 }
  const check = (r: DOMRect) => {
    if (r.width < 0.01 || r.height < 0.01) return
    worst.top = Math.max(worst.top, edge.top - r.top)
    worst.right = Math.max(worst.right, r.right - edge.right)
    worst.bottom = Math.max(worst.bottom, r.bottom - edge.bottom)
    worst.left = Math.max(worst.left, edge.left - r.left)
  }
  const texts = document.createTreeWalker(section, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (texts.nextNode()) {
    const node = texts.currentNode as Text
    // Accessibility copies of formulas are invisible.
    if (!node.data.trim() || node.parentElement!.closest('style, script, mjx-assistive-mml, .katex-mathml')) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) check(r)
  }
  // Pictures placed freely may well bleed off the slide.
  for (const el of section.querySelectorAll('img:not(.emoji):not([class^="mp"]), table, mjx-container > svg')) check(el.getBoundingClientRect())
  const [side, by] = (Object.entries(worst) as [Overflow['side'], number][]).reduce((a, b) => (b[1] > a[1] ? b : a))
  return by / k > TOLERANCE ? { side, by: Math.round(by / k) } : null
}
