// The user's own Marp themes: CSS files that stay where they are, so edits to them show up here.
import { invoke } from '@tauri-apps/api/core'
import { getGlobal, setGlobal } from './deck'
import * as canvas from './canvas'
import { guard, pick } from './files'
import { setSettings, settings } from './settings'
import { renderer, resolveImage, store } from './store'
import { toast } from './ui'

const BUILT_IN: [string, string][] = [['default', 'Default'], ['gaia', 'Gaia'], ['uncover', 'Uncover']]

interface Theme {
  path: string
  name: string
  file: string
}
let themes: Theme[] = []

export const options = (): [string, string][] => [...BUILT_IN, ...themes.map((t) => [t.name, t.name] as [string, string])]
export const isOwn = (name: string) => themes.some((t) => t.name === name)

async function read(path: string): Promise<Theme> {
  const file = await invoke<string>('read_theme', { path })
  // Pictures are relative to the theme, not to the deck.
  const css = file.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (all, _q, ref: string) => {
    const p = resolveImage(ref, path)
    return p && /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(p) ? `url("${p.replace(/\\/g, '/')}")` : all
  })
  if (!/@theme\s+[^\s*]+/.test(css)) throw new Error('テーマ名がありません。CSS の先頭に /* @theme 名前 */ を書いてください。')
  const name = /@theme\s+([^\s*]+)/.exec(css)![1]
  if (BUILT_IN.some(([n]) => n === name)) throw new Error(`「${name}」は標準のテーマと同じ名前です。@theme の名前を変えてください。`)
  try {
    renderer.addTheme(css)
  } catch (e) {
    throw new Error(`テーマの CSS を読み込めません: ${e instanceof Error ? e.message : e}`)
  }
  return { path, name, file }
}

export async function load() {
  const failed: string[] = []
  for (const path of settings.themes)
    try {
      themes.push(await read(path))
    } catch {
      failed.push(path)
    }
  if (failed.length) toast(`テーマを読み込めませんでした: ${failed.join(', ')}`, true)
  setInterval(() => void refresh(), 1000)
}

/** Show changes to the theme in use as soon as its file is saved. */
let refreshing = false
async function refresh() {
  const used = themes.find((t) => t.name === getGlobal(store.text, 'theme'))
  if (!used || refreshing || canvas.locked()) return
  refreshing = true
  try {
    const file = await invoke<string>('read_theme', { path: used.path })
    if (file === used.file) return
    used.file = file // report a broken version only once
    const next = await read(used.path)
    if (next.name !== used.name) renderer.removeTheme(used.name)
    Object.assign(used, next)
    store.rerender()
  } catch (e) {
    if (e instanceof Error) toast(e.message, true) // a missing file keeps its last look
  } finally {
    refreshing = false
  }
}

export async function add() {
  await guard(async () => {
    const path = await pick('css')
    if (!path) return
    const next = await read(path)
    const old = themes.filter((t) => t.name === next.name || t.path === path)
    for (const t of old) if (t.name !== next.name) renderer.removeTheme(t.name)
    themes = [...themes.filter((t) => !old.includes(t)), next]
    setSettings({ themes: [...settings.themes.filter((p) => p !== path && !old.some((t) => t.path === p)), path] })
    canvas.finish()
    store.change(setGlobal(store.text, 'theme', next.name))
    store.rerender()
    toast(`テーマ「${next.name}」を追加しました。CSS を保存すると、変更がすぐ反映されます。`)
  })
}

/** Forget the theme in use. The file and the deck are left as they are. */
export function remove(name: string) {
  const gone = themes.find((t) => t.name === name)
  if (!gone) return
  themes = themes.filter((t) => t !== gone)
  renderer.removeTheme(name)
  setSettings({ themes: settings.themes.filter((p) => p !== gone.path), ...(settings.newTheme === name ? { newTheme: 'default' } : {}) })
  store.rerender()
  toast(`テーマ「${name}」の登録を外しました(CSS ファイルは残ります)`)
}
