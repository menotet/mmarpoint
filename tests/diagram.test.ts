import { expect, test } from 'vitest'
import { DeckRenderer, renderForExport, setImage } from '../src/deck'
import { drawDiagram, readDiagram } from '../src/diagram-svg'
import { TEMPLATES } from '../src/diagram-templates'

test('every template draws, without parts that only some viewers show, and can be read back', async () => {
  for (const [name, source] of TEMPLATES) {
    const svg = await drawDiagram({ source, theme: 'neutral' })
    expect(svg, name).not.toMatch(/<foreignObject|<script/)
    expect(svg, name).toMatch(/^<svg width="\d[\d.]*" height="\d[\d.]*"/)
    expect(readDiagram(svg)).toEqual({ source, theme: 'neutral' })
  }
})

test('special characters survive; broken text is refused; other SVGs are left alone', async () => {
  const source = 'flowchart LR\n  A["a & b < c > &lt;"] --> B'
  expect(readDiagram(await drawDiagram({ source, theme: 'default' }))?.source).toBe(source)
  await expect(drawDiagram({ source: 'flowchart LR\n A -->', theme: 'default' })).rejects.toThrow()
  expect(readDiagram('<svg></svg>')).toBeNull()
})

test('an image object can show another file', () => {
  const slide = '<img class="mp1" src="images/a.svg">\n\n<style scoped>\n.mp1 { position: absolute; }\n</style>'
  expect(setImage(slide, 'mp1', 'images/$&.svg')).toContain('<img class="mp1" src="images/$&.svg">')
  expect(setImage(slide, 'mp2', 'x')).toBe(slide)
})

test('own themes apply to the slides and the export', () => {
  const css = '/* @theme corp */\n@import "default";\nsection { background: #123456; }'
  const r = new DeckRenderer()
  const text = '---\ntheme: corp\n---\n\n# A\n'
  expect(r.render(text).css).not.toContain('#123456')
  expect(r.addTheme(css)).toBe('corp')
  expect(r.render(text).css).toContain('#123456')
  expect(renderForExport(text, [css]).css).toContain('#123456')
  r.removeTheme('corp')
  expect(r.render(text).css).not.toContain('#123456')
  expect(() => r.addTheme('section { color: red }')).toThrow()
})
