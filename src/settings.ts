// Preferences of this computer. They never change the deck being edited.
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
}

const KEY = 'mmarpoint.settings'
export const DEFAULTS: Readonly<Settings> = {
  showCode: true, showNotes: true, codeSize: 13, wrapCode: true,
  snap: true, grips: true, autosave: false,
  newTheme: 'default', newSize: '16:9', newPaginate: true,
}

/** Stored values, ignoring anything unknown or of the wrong type. */
export function parseSettings(json: string | null): Settings {
  const result: Record<string, unknown> = { ...DEFAULTS }
  try {
    const stored = JSON.parse(json ?? '{}') ?? {}
    for (const [k, v] of Object.entries(DEFAULTS)) if (typeof stored[k] === typeof v) result[k] = stored[k]
  } catch {
    /* damaged: use the defaults */
  }
  result.codeSize = Math.min(32, Math.max(9, result.codeSize as number))
  return result as unknown as Settings
}

export const settings: Settings = parseSettings(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY))

const listeners: (() => void)[] = []
export const onSettings = (fn: () => void) => void listeners.push(fn)

export function setSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch)
  localStorage.setItem(KEY, JSON.stringify(settings))
  listeners.forEach((fn) => fn())
}

/** Markdown of a new deck. */
export function newDeckSource(s: Settings = settings): string {
  const head = ['marp: true', `theme: ${s.newTheme}`]
  if (s.newSize !== '16:9') head.push(`size: ${s.newSize}`)
  if (s.newPaginate) head.push('paginate: true')
  return `---\n${head.join('\n')}\n---\n\n# \n`
}
