// Diagram editor: Mermaid text on the left, the picture on the right. The result
// is saved as an SVG beside the deck, so every Marp tool shows it, and carries
// its text along for editing again.
import { invoke } from '@tauri-apps/api/core'
import * as canvas from './canvas'
import { drawDiagram, readDiagram, type Diagram } from './diagram-svg'
import { TEMPLATES } from './diagram-templates'
import { ensureSaved, guard, placeImage } from './files'
import { resolveImage, store } from './store'
import { h, toast } from './ui'

const THEMES: [string, string][] = [['default', '標準'], ['neutral', 'モノクロ'], ['forest', '緑'], ['dark', '暗い背景用']]

const base64 = (s: string) => btoa([...new TextEncoder().encode(s)].map((b) => String.fromCharCode(b)).join(''))
const fromBase64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)))

export async function newDiagram() {
  if (document.querySelector('dialog[open]')) return
  canvas.finish()
  if (!(await ensureSaved())) return
  const svg = await ask({ source: TEMPLATES[0][1], theme: 'default' }, true)
  if (svg) await guard(async () => placeImage(await save(svg), true))
}

/** Edit the diagram in the selected image object. */
export async function editDiagram() {
  const image = canvas.selectedImage()
  if (!image || document.querySelector('dialog[open]')) return
  await guard(async () => {
    const path = resolveImage(image.src, store.path)
    const url = path && (await invoke<string>('image_data_url', { path }))
    const diagram = url && url.startsWith('data:image/svg+xml') ? readDiagram(fromBase64(url.split(',')[1])) : null
    if (!diagram) return toast('この画像は、作図で作った図ではないため編集できません')
    const svg = await ask(diagram, false)
    if (!svg) return
    const ref = await save(svg)
    const [, w, hh] = /width="([\d.]+)" height="([\d.]+)"/.exec(svg)!
    canvas.replaceImage(image.cls, ref, +hh / +w)
  })
}

/** Earlier versions stay on disk: undo and other slides may still show them. */
const save = (svg: string) => invoke<string>('import_image_bytes', { docPath: store.path, name: 'diagram.svg', base64: base64(svg) })

function ask(start: Diagram, isNew: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    let { theme } = start
    let svg: string | null = null
    let result: string | null = null
    let run = 0
    let timer = 0
    const text = h('textarea', { value: start.source, spellcheck: false, ariaLabel: '図のテキスト' }) as HTMLTextAreaElement
    const picture = h('img', { alt: 'プレビュー' }) as HTMLImageElement
    const note = h('div', { className: 'note', role: 'status' })
    const submit = h('button', { className: 'main', type: 'submit' }, isNew ? '挿入' : '更新') as HTMLButtonElement
    const draw = async () => {
      const mine = ++run
      let error = ''
      let made: string | null = null
      try {
        made = await drawDiagram({ source: text.value.trim(), theme })
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
      }
      if (mine !== run) return
      svg = made
      // The last good picture stays while the text is incomplete.
      if (svg) picture.src = `data:image/svg+xml;base64,${base64(svg)}`
      picture.classList.toggle('stale', !svg)
      note.classList.toggle('error', !!error)
      note.textContent = error ? `図にできません: ${error}` : 'Mermaid の書き方が使えます。Ctrl+Enter で確定します。'
      submit.disabled = !svg
    }
    const later = () => {
      run++
      submit.disabled = true
      clearTimeout(timer)
      timer = window.setTimeout(() => void draw(), 200)
    }
    text.addEventListener('input', later)
    text.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.shiftKey || e.isComposing) return
      e.preventDefault()
      document.execCommand('insertText', false, '  ')
    })
    const dlg = h('dialog', { className: 'modal diagram', ariaLabel: '作図' },
      h('form', { method: 'dialog' },
        h('h2', {}, isNew ? '図を挿入' : '図を編集'),
        h('div', { className: 'templates' }, ...TEMPLATES.map(([name, source]) => h('button', { type: 'button', title: 'ひな形に置き換える(Ctrl+Z で戻せます)', onclick: () => {
          text.focus()
          text.select()
          document.execCommand('insertText', false, source) // keeps the undo history
        } }, name))),
        h('div', { className: 'panes' }, text, h('div', { className: 'preview' }, picture)),
        note,
        h('footer', {},
          h('label', { className: 'where' }, '配色 ', h('select', { ariaLabel: '図の配色', onchange: (e: Event) => {
            theme = (e.target as HTMLSelectElement).value
            later()
          } }, ...THEMES.map(([v, l]) => h('option', { value: v, selected: v === theme }, l)))),
          h('button', { type: 'button', onclick: () => dlg.close() }, 'キャンセル'), submit))) as HTMLDialogElement
    const finish = () => {
      if (submit.disabled) return
      result = svg
      dlg.close()
    }
    dlg.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault()
      finish()
    })
    dlg.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.ctrlKey || e.isComposing) return
      e.preventDefault()
      finish()
    })
    dlg.addEventListener('close', () => {
      clearTimeout(timer)
      run++
      dlg.remove()
      resolve(result)
    })
    document.body.append(dlg)
    dlg.showModal()
    text.focus()
    submit.disabled = true
    void draw()
  })
}
