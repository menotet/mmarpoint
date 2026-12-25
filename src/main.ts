import { browser } from '@marp-team/marp-core/browser'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import * as canvas from './canvas'
import { setNotes } from './deck'
import * as files from './files'
import { refresh, start } from './present'
import { editDiagram } from './diagram'
import * as themes from './themes'
import { openMathEditor } from './math'
import * as reorder from './reorder'
import * as ribbon from './ribbon'
import { hooks as settingsHooks, newDeckSource, onSettings, settings } from './settings'
import { store } from './store'
import * as thumbs from './thumbs'
import { toast } from './ui'

browser() // Marp's auto-scaling custom elements

const notes = document.getElementById('notes') as HTMLTextAreaElement
const $ = (id: string) => document.getElementById(id)!

function refreshSlide() {
  const slide = store.deck.slides[store.current]
  if (document.activeElement !== notes) notes.value = slide.notes.join('\n\n')
  $('pos').textContent = `スライド ${store.current + 1} / ${store.deck.slides.length}`
  thumbs.hooks.checked()
  ribbon.render()
}

function hint() {
  const s = canvas.state.session
  $('hint').textContent = !s
    ? canvas.state.count > 1
      ? 'ドラッグでまとめて移動。「整列」でそろえられます'
      : canvas.state.selected
      ? 'ドラッグで移動、ダブルクリックで編集、Shift+クリックで複数選択'
      : 'クリックで文字や数式を編集、⠿ で並べ替え、✥ で自由に移動、余白をダブルクリックでテキストを追加'
    : s.raw && s.kind !== 'code'
      ? 'この部分は Markdown のまま編集します'
      : s.kind === 'cell'
        ? 'Tab で次のセル、Enter で改行'
        : s.kind === 'li'
          ? 'Enter で次の項目、Tab で字下げ'
          : ''
}

canvas.imageEditor.open = () => void editDiagram()
thumbs.hooks.checked = () => {
  const text = thumbs.warning()
  $('warning').textContent = text && `⚠ ${text}`
}
canvas.mathEditor.open = (target) => void openMathEditor(target)

store.onRender = () => {
  reorder.hide()
  canvas.render()
  thumbs.render()
  refreshSlide()
  refresh()
  files.updateTitle()
  files.keepDraft()
  files.scheduleAutosave()
}
store.onSelect = () => {
  if (canvas.state.session) canvas.finish()
  if (canvas.state.selected) canvas.selectObject(null)
  reorder.hide()
  canvas.render()
  thumbs.select(true)
  refreshSlide()
}
canvas.hooks.changed = () => {
  if (canvas.busy()) reorder.hide()
  ribbon.render()
  hint()
}

notes.addEventListener('input', () => {
  const current = store.fresh().slides[store.current].notes
  store.editSlide((s) => setNotes(s, current, notes.value))
})
notes.addEventListener('blur', refreshSlide)

// Clicking the code, the notes or the slide list ends a canvas edit.
addEventListener('pointerdown', (e) => {
  if ((e.target as Element).closest('#code, #notes, #thumbs, #status')) canvas.selectObject(null)
}, true)

const ctrlKeys: Record<string, (e: KeyboardEvent) => unknown> = {
  s: (e) => files.save(e.shiftKey),
  o: () => files.open(),
  n: () => files.newDeck(),
  m: () => ribbon.newSlide(),
  e: () => openMathEditor(canvas.newMath()),
}
const editKeys: Record<string, () => unknown> = {
  b: () => canvas.format('bold'),
  i: () => canvas.format('italic'),
  u: () => canvas.format('underline'),
  '0': () => canvas.blockType(''),
  '1': () => canvas.blockType('# '),
  '2': () => canvas.blockType('## '),
  '3': () => canvas.blockType('### '),
}
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return
  const key = e.key.toLowerCase()
  const ctrl = e.ctrlKey || e.metaKey
  const run = (f: () => unknown) => {
    e.preventDefault()
    void f()
  }
  if (e.key === 'F5') return run(() => start(e.shiftKey ? store.current : 0, e.altKey || undefined))
  if (ctrl && !e.altKey && ctrlKeys[key]) return run(() => ctrlKeys[key](e))
  if ((e.target as Element).closest('.cm-editor, input, textarea, select')) return
  if (ctrl && key === 'z') return run(e.shiftKey ? ribbon.redo : ribbon.undo)
  if (ctrl && key === 'y') return run(ribbon.redo)
  if (canvas.state.session) {
    if (ctrl && editKeys[key]) run(editKeys[key])
    return
  }
  if (ctrl && key === 'a') return run(canvas.selectAll)
  if (!canvas.state.selected) {
    if (ctrl && key === 'd') run(thumbs.duplicateSlide)
    else if (e.key === 'PageDown') run(() => store.select(store.current + 1))
    else if (e.key === 'PageUp') run(() => store.select(store.current - 1))
    return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') run(canvas.deleteObject)
  else if (e.key === 'Escape') run(() => canvas.selectObject(null))
  else if (ctrl && key === 'd') run(() => canvas.copyObject() && canvas.pasteObject())
  else if (ARROWS[e.key]) {
    const [x, y] = ARROWS[e.key]
    const n = e.shiftKey ? 10 : 1
    run(() => canvas.nudge(x * n, y * n, e.repeat))
  }
})

// Object clipboard. A marker on the system clipboard tells our own copies apart from newer ones.
const MARKER = 'mmarpoint-object'
const inField = (t: EventTarget | null) => t instanceof Element && !!t.closest('.cm-editor, input, textarea')
for (const type of ['copy', 'cut'] as const)
  addEventListener(type, (e) => {
    if (inField(e.target) || canvas.state.session || !canvas.copyObject()) return
    e.preventDefault()
    e.clipboardData!.setData('text/plain', MARKER)
    if (type === 'cut') canvas.deleteObject()
  })
addEventListener('paste', (e) => {
  const image = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
  if (image) {
    e.preventDefault()
    void files.pasteImage(image)
  } else if (!inField(e.target) && !canvas.state.session && e.clipboardData?.getData('text/plain') === MARKER) canvas.pasteObject()
}, true)

void getCurrentWebview().onDragDropEvent(async ({ payload }) => {
  if (payload.type !== 'drop' || document.querySelector('dialog[open]')) return
  const doc = payload.paths.find((p) => /\.(md|markdown)$/i.test(p))
  if (doc) return files.open(doc)
  for (const p of payload.paths) await files.insertImage(p)
})

// Resizable side panels.
document.querySelectorAll<HTMLElement>('.split').forEach((bar) => {
  const pane = $(bar.dataset.for!)
  bar.addEventListener('pointerdown', (e) => {
    bar.setPointerCapture(e.pointerId)
    const x = e.clientX
    const w = pane.offsetWidth
    const dir = pane.id === 'thumbs' ? 1 : -1
    const move = (ev: PointerEvent) => {
      const max = innerWidth * 0.6
      pane.style.width = `${Math.max(dir > 0 ? 110 : 0, Math.min(max, w + (ev.clientX - x) * dir))}px`
    }
    bar.addEventListener('pointermove', move)
    bar.addEventListener('lostpointercapture', () => bar.removeEventListener('pointermove', move), { once: true })
  })
})

function applySettings() {
  $('code').hidden = !settings.showCode
  document.querySelector<HTMLElement>('.split[data-for="code"]')!.hidden = !settings.showCode
  $('notes-bar').hidden = !settings.showNotes
  $('code').style.setProperty('--code-size', `${settings.codeSize}px`)
}
settingsHooks.failed = (e) => toast(`設定を保存できませんでした: ${e}`, true)
applySettings()
onSettings(() => {
  applySettings()
  store.view.requestMeasure()
  reorder.hide()
  files.scheduleAutosave()
  ribbon.render()
})

store.init($('code'), newDeckSource())
files.updateTitle()
hint()
void themes.load().then(files.startup)
