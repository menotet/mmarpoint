// Opening, saving, images and exports, backed by the Rust commands.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { renderForExport } from './deck'
import * as canvas from './canvas'
import { merge3 } from './merge'
import { newDeckSource, setSettings, settings } from './settings'
import { IMAGE_REF, renderer, resolveImage, store } from './store'
import { dialog, toast } from './ui'

const DRAFT = 'mmarpoint.draft'

const win = getCurrentWindow()
const baseName = (p: string) => p.replace(/^.*[\\/]/, '')
const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '')
export const docName = () => (store.path ? baseName(store.path) : '無題.md')

export async function guard<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work()
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true)
    return undefined
  }
}

export const pick = (kind: string, name?: string) => invoke<string | null>('pick_path', { kind, name, dir: store.path ? dirName(store.path) : null })

let shownTitle = ''
export function updateTitle() {
  const title = `${store.modified ? '● ' : ''}${docName()} - mmarpoint`
  if (title === shownTitle) return
  shownTitle = title
  void win.setTitle(title)
}

/** True when it is fine to discard the current document. */
async function mayLeave(): Promise<boolean> {
  canvas.finish()
  await fileWork
  if (!store.modified) return true
  const { choice } = await dialog(`「${docName()}」への変更を保存しますか?`, [['save', '保存'], ['discard', '保存しない'], ['cancel', 'キャンセル']])
  if (choice === 'save') return save()
  return choice === 'discard'
}

function loaded() {
  autosaveBlocked = false
  localStorage.removeItem(DRAFT)
  canvas.selectObject(null)
  canvas.render(true)
  updateTitle()
  watch()
}

export async function newDeck() {
  if (!(await mayLeave())) return
  store.load(newDeckSource(), null)
  loaded()
}

export async function openPath(path: string) {
  await guard(async () => {
    const doc = await invoke<{ path: string; text: string; crlf: boolean; stamp: string }>('open_document', { path })
    store.load(doc.text, doc.path, doc.crlf, doc.stamp)
    loaded()
  })
}

export async function open(path?: string) {
  if (!(await mayLeave())) return
  const target = path ?? (await guard(() => pick('open')))
  if (target) await openPath(target)
}

export async function save(as = false): Promise<boolean> {
  canvas.finish()
  await fileWork // it may be about to change the stamp
  let path = store.path
  if (as || !path) {
    path = (await guard(() => pick('save', docName()))) ?? null
    if (!path) return false
    if (!/\.[^\\/.]+$/.test(path)) path += '.md'
  }
  const target = path
  const inPlace = !as && target === store.path
  let text = ''
  const done = await exclusive(() => guard(async () => {
    const write = () => {
      text = store.text
      // With "save as", the dialog has already confirmed overwriting.
      return invoke<string>('save_document', { path: target, text, crlf: store.crlf, stamp: inPlace ? store.stamp : null })
    }
    for (let i = 0; ; i++) {
      try {
        return await write()
      } catch (e) {
        if (e !== 'conflict' || i > 3) throw e === 'conflict' ? 'ファイルが変更され続けているため保存できませんでした。もう一度お試しください。' : e
        await pull()
      }
    }
  }))
  if (!done) return false
  const moved = store.path !== path
  store.path = path
  store.stamp = done
  autosaveBlocked = false
  store.savedText = text
  localStorage.removeItem(DRAFT)
  if (moved) {
    store.load(store.text, path, store.crlf, done)
    canvas.render(true)
  }
  watch()
  updateTitle()
  canvas.hooks.changed()
  toast('保存しました')
  return true
}

// ---- Living with other editors -------------------------------------------
// Text from other programs is merged in as soon as it is saved there; with
// autosave on, changes made here reach the file, and so the other editor, as quickly.

let fileWork: Promise<unknown> = Promise.resolve()
/** Reads and writes of the document run one at a time, so the stamp stays true. */
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = fileWork.then(work, work)
  fileWork = next.catch(() => {})
  return next
}

const watch = () => void guard(() => invoke('watch_document', { path: store.path }))
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Merge what is on disk into the open document. */
async function pull() {
  const path = store.path
  if (!path) return
  let doc: { text: string; crlf: boolean; stamp: string }
  do {
    while (canvas.locked()) await pause(100) // mid-drag, IME conversion or a dialog
    doc = await invoke('open_document', { path })
    if (store.path !== path || doc.stamp === store.stamp) return
  } while (canvas.locked())
  const merged = merge3(store.savedText, store.text, doc.text)
  let text = merged.theirs
  if (merged.conflict) {
    canvas.finish()
    const { choice } = await dialog(
      `「${docName()}」の同じ箇所が、別のアプリでも変更されました。どちらの内容を使いますか?\n(ほかの箇所の変更は、両方とも残ります)`,
      [['theirs', '別のアプリの内容'], ['mine', 'この画面の内容']],
    )
    if (choice === 'mine') text = merged.mine
  }
  const at = store.applyExternal(text, merged.conflict, canvas.yieldTo)
  store.savedText = doc.text
  store.stamp = doc.stamp
  store.crlf = doc.crlf
  autosaveBlocked = false
  // While working in the other editor, show what is being changed there.
  if (at !== null && !document.hasFocus() && !document.body.classList.contains('presenting')) {
    const i = store.slideAt(at)
    if (i >= 0 && i !== store.current) store.select(i)
  }
  updateTitle()
  canvas.hooks.changed()
  keepDraft()
  scheduleAutosave()
}

void listen('document-changed', () => {
  void exclusive(pull).catch((e) => toast(`別のアプリでの変更を読み込めませんでした: ${e}`, true))
})

let autosaveTimer = 0
/** Set after a failure, until the next successful save or merge. */
let autosaveBlocked = false

export function scheduleAutosave() {
  // Not restarted by further typing: the other editor should see it as it happens.
  if (autosaveTimer || !settings.autosave || autosaveBlocked || !store.path || !store.modified) return
  autosaveTimer = window.setTimeout(() => {
    autosaveTimer = 0
    if (canvas.locked()) return scheduleAutosave()
    void exclusive(autosave)
  }, 400)
}

async function autosave() {
  const { path, text, crlf, stamp } = store
  if (!settings.autosave || autosaveBlocked || !path || !store.modified) return
  try {
    const next = await invoke<string>('save_document', { path, text, crlf, stamp })
    if (store.path !== path) return
    store.stamp = next
    store.savedText = text
    if (!store.modified) localStorage.removeItem(DRAFT)
    updateTitle()
    canvas.hooks.changed()
    scheduleAutosave()
  } catch (e) {
    if (e === 'conflict') return pull() // merge first; that schedules another try
    autosaveBlocked = true
    toast(`自動保存できませんでした: ${e}`, true)
  }
}

export async function editInVscode() {
  canvas.finish()
  if (!store.path && !(await save())) return
  if (!settings.autosave) setSettings({ autosave: true })
  if (store.modified) await save()
  await guard(async () => {
    await invoke('open_in_vscode', { path: store.path })
    toast('自動保存をオンにしました。VS Code で保存した内容は、すぐこの画面に反映されます。')
  })
}

// ---- Drafts -------------------------------------------------------------

let draftTimer = 0
export function keepDraft() {
  clearTimeout(draftTimer)
  draftTimer = window.setTimeout(() => {
    if (!store.modified) return localStorage.removeItem(DRAFT)
    try {
      localStorage.setItem(DRAFT, JSON.stringify({ path: store.path, text: store.text, crlf: store.crlf, stamp: store.stamp, base: store.savedText }))
    } catch {
      /* over quota: the draft is only a safety net */
    }
  }, 1000)
}

export async function startup() {
  const saved = localStorage.getItem(DRAFT)
  const file = await guard(() => invoke<string | null>('startup_file'))
  if (saved) {
    const d = JSON.parse(saved)
    const { choice } = await dialog(`前回保存されなかった「${d.path ? baseName(d.path) : '無題'}」の編集内容があります。復元しますか?`, [['yes', '復元する'], ['no', '破棄する']])
    if (choice !== 'no') {
      store.load(d.text, d.path, d.crlf, d.stamp)
      store.savedText = d.base ?? '\0' // what the edits were based on
      canvas.render(true)
      updateTitle()
      watch()
      return
    }
    localStorage.removeItem(DRAFT)
  }
  if (file) await openPath(file)
}

void win.onCloseRequested(async (e) => {
  e.preventDefault()
  if (document.querySelector('dialog[open]')) return
  if (await mayLeave()) {
    clearTimeout(draftTimer)
    localStorage.removeItem(DRAFT)
    await win.destroy()
  }
})

// ---- Images -------------------------------------------------------------

/** Images are stored relative to the deck, so it needs a location first. */
export async function ensureSaved(): Promise<boolean> {
  if (store.path) return true
  const { choice } = await dialog('画像はスライドと同じフォルダーの images に保存されます。先にスライドを保存してください。', [['save', '保存する'], ['cancel', 'キャンセル']])
  return choice === 'save' && save()
}

/** `fill`: also enlarge, for pictures that stay sharp. */
export async function placeImage(ref: string, fill = false) {
  const { width, height } = store.deck
  const size = await new Promise<[number, number]>((resolve) => {
    const img = new Image()
    img.onload = () => resolve([img.naturalWidth || 400, img.naturalHeight || 300])
    img.onerror = () => resolve([400, 300])
    void invoke<string>('image_data_url', { path: resolveImage(ref, store.path) }).then((url) => (img.src = url), img.onerror as () => void)
  })
  const f = Math.min(fill ? 2.5 : 1, (width * (fill ? 0.65 : 0.5)) / size[0], (height * 0.6) / size[1])
  const [w, hh] = [size[0] * f, size[1] * f].map(Math.round)
  canvas.insertObject({ left: `${Math.round((width - w) / 2)}px`, top: `${Math.round((height - hh) / 2)}px`, width: `${w}px`, height: `${hh}px` }, { src: ref })
}

async function importFrom(source?: string): Promise<string | undefined> {
  if (!(await ensureSaved())) return
  return guard(async () => {
    const path = source ?? (await pick('image'))
    return path ? await invoke<string>('import_image', { docPath: store.path, source: path }) : undefined
  })
}

export async function insertImage(source?: string) {
  const ref = await importFrom(source)
  if (ref) await placeImage(ref)
}

export async function backgroundImage(mode: string) {
  const ref = await importFrom()
  if (ref) store.editSlide((s) => `![bg${mode ? ` ${mode}` : ''}](${ref})\n\n${s}`)
}

export async function pasteImage(file: File) {
  if (!(await ensureSaved())) return
  await guard(async () => {
    const base64 = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve((r.result as string).split(',')[1])
      r.onerror = () => reject(r.error)
      r.readAsDataURL(file)
    })
    const ext = file.type === 'image/svg+xml' ? 'svg' : file.type.split('/')[1]
    const name = /\.\w+$/.test(file.name) ? file.name : `image.${ext}`
    await placeImage(await invoke<string>('import_image_bytes', { docPath: store.path, name, base64 }))
  })
}

// ---- Export -------------------------------------------------------------

const exportName = (ext: string) => docName().replace(/\.[^.]*$/, '') + `.${ext}`

export async function exportPdf(path?: string | null) {
  canvas.finish()
  path ??= await guard(() => pick('pdf', exportName('pdf')))
  if (!path) return
  toast('PDF を書き出しています…')
  const deck = store.fresh()
  const sheet = document.getElementById('print')!
  await guard(async () => {
    sheet.innerHTML = deck.slides.map((s) => s.html).join('')
    try {
      // Images and web fonts must be ready before printing.
      await document.fonts.ready
      const images = [...sheet.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))
      await Promise.race([Promise.all(images), new Promise((r) => setTimeout(r, 10_000))])
      // Give auto-scaled elements time to measure and redraw.
      await new Promise((r) => setTimeout(r, 100))
      await invoke('export_pdf', { path, width: deck.width, height: deck.height })
    } finally {
      sheet.replaceChildren()
    }
    toast('PDF を書き出しました')
  })
}

const PLAYER = `(()=>{const s=[...document.querySelectorAll('.marpit>svg')];let i=Math.max(0,(+location.hash.slice(1)||1)-1);
const go=n=>{i=Math.max(0,Math.min(s.length-1,n));s.forEach((e,k)=>e.classList.toggle('on',k===i));history.replaceState(null,'','#'+(i+1))};
addEventListener('keydown',e=>{if(['ArrowRight','ArrowDown','PageDown',' ','Enter'].includes(e.key))go(i+1);else if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key))go(i-1);else if(e.key==='Home')go(0);else if(e.key==='End')go(s.length-1);else if(e.key==='f')document.documentElement.requestFullscreen()});
addEventListener('click',e=>{if(!e.target.closest('a'))go(i+(e.clientX<innerWidth/3?-1:1))});go(i)})()`

export async function exportHtml(path?: string | null) {
  canvas.finish()
  path ??= await guard(() => pick('html', exportName('html')))
  if (!path) return
  await guard(async () => {
    let { html, css } = renderForExport(store.text, renderer.themes())
    const refs = new Map<string, string>()
    const missing: string[] = []
    for (const m of (html + css).matchAll(IMAGE_REF)) {
      const file = resolveImage(m[2], store.path)
      if (!file || refs.has(m[2])) continue
      try {
        refs.set(m[2], await invoke<string>('image_data_url', { path: file }))
      } catch {
        missing.push(m[2])
      }
    }
    const embed = (s: string) => s.replace(IMAGE_REF, (all, pre, ref) => (refs.has(ref) ? pre + refs.get(ref) : all))
    html = embed(html)
    css = embed(css)
    const title = docName().replace(/[<&]/g, '')
    await invoke('write_export', {
      path,
      text: `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>${css}</style>
<style>@media screen{body{margin:0;background:#000}.marpit>svg{display:none;width:100vw;height:100vh}.marpit>svg.on{display:block}}@media print{body{margin:0}}</style>
</head><body>${html}<script>${PLAYER}</script></body></html>
`,
    })
    if (missing.length) toast(`HTML を書き出しましたが、画像が見つかりません: ${missing.join(', ')}`, true)
    else toast('HTML を書き出しました')
  })
}
