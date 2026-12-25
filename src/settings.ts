// Preferences of this computer, or of a portable folder. They never change the deck being edited.
import { invoke } from '@tauri-apps/api/core'

export interface Settings {
  showCode: boolean
  showNotes: boolean
  codeSize: number
  wrapCode: boolean
  snap: boolean
  grips: boolean
  autosave: boolean
  newTheme: string
  newSize: string
  newPaginate: boolean
  /** Show notes and the next slide here, and the slides in a second window. */
  presenter: boolean
  noteSize: number
  /** CSS files of the user's own themes. */
  themes: string[]
}

const KEY = 'mmarpoint.settings'
export const DEFAULTS: Readonly<Settings> = {
  showCode: true, showNotes: true, codeSize: 13, wrapCode: true,
  snap: true, grips: true, autosave: false,
  newTheme: 'default', newSize: '16:9', newPaginate: true,
  presenter: false, noteSize: 24, themes: [],
}

/** Stored values, ignoring anything unknown or of the wrong type. */
export function parseSettings(json: string | null): Settings {
  const result: Record<string, unknown> = { ...DEFAULTS }
  try {
    const stored = JSON.parse(json ?? '{}') ?? {}
    for (const [k, v] of Object.entries(DEFAULTS)) if (Array.isArray(v) ? Array.isArray(stored[k]) : typeof stored[k] === typeof v) result[k] = stored[k]
  } catch {
    /* damaged: use the defaults */
  }
  result.codeSize = Math.min(32, Math.max(9, result.codeSize as number))
  result.noteSize = Math.min(60, Math.max(12, result.noteSize as number))
  result.themes = (result.themes as unknown[]).filter((t) => typeof t === 'string')
  return result as unknown as Settings
}

/** Content of config/settings.json, given by the program when used as a portable folder. */
const portable = (globalThis as { __MMARPOINT_SETTINGS__?: string }).__MMARPOINT_SETTINGS__

export const settings: Settings = parseSettings(portable ?? (typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)))

/** Set by the main module. */
export const hooks = { failed: (_error: unknown) => {} }
let writing: Promise<unknown> = Promise.resolve()

const listeners: (() => void)[] = []
export const onSettings = (fn: () => void) => void listeners.push(fn)

export function setSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch)
  if (portable === undefined) localStorage.setItem(KEY, JSON.stringify(settings))
  else {
    // One after another, so the newest wins.
    const text = `${JSON.stringify(settings, null, 2)}\n`
    writing = writing.then(() => invoke('write_settings', { text })).catch((e) => hooks.failed(e))
  }
  listeners.forEach((fn) => fn())
}

/** Markdown of a new deck. */
export function newDeckSource(s: Settings = settings): string {
  const head = ['marp: true', `theme: ${s.newTheme}`]
  if (s.newSize !== '16:9') head.push(`size: ${s.newSize}`)
  if (s.newPaginate) head.push('paginate: true')
  return `---\n${head.join('\n')}\n---\n\n# \n`
}
