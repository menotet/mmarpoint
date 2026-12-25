// Mermaid text -> a self-contained SVG file that keeps the text for editing later.
// No DOM access, so it is unit-testable.

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&')

export interface Diagram {
  source: string
  theme: string
}

/** Rejects with a readable message if the text is not a valid diagram. */
export async function drawDiagram({ source, theme }: Diagram): Promise<string> {
  const { createMermaid } = await import('mermaid')
  const mermaid = createMermaid()
  mermaid.initialize({ theme: theme as 'default', securityLevel: 'strict', fontFamily: '"Segoe UI", "Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", sans-serif' })
  const { svg } = await mermaid.render('diagram', source)
  const [, , , w, h] = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg) ?? []
  // As an image it needs a size of its own.
  return svg.replace(/<svg\b[^>]*>/, (tag) =>
    `${tag.replace(/ (?:width|height)="[^"]*"/g, '').replace(/^<svg/, `<svg width="${w}" height="${h}"`)}<metadata data-mmarpoint="${theme}">${escape(source)}</metadata>`)
}

/** The text of a diagram made here, or null for any other SVG. */
export function readDiagram(svg: string): Diagram | null {
  const m = /<metadata data-mmarpoint="([\w-]*)">([\s\S]*?)<\/metadata>/.exec(svg)
  return m && { theme: m[1], source: unescape(m[2]).replace(/\r\n/g, '\n') }
}
