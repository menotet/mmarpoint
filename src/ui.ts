// Small DOM helpers: element builder, menus, dialogs, toast.
type Props = Record<string, unknown>

export function h(tag: string, props: Props = {}, ...children: (Node | string | null)[]): HTMLElement {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener)
    else if (k in el && k !== 'list') (el as any)[k] = v
    else if (v !== undefined && v !== false) el.setAttribute(k, String(v))
  }
  el.append(...children.filter((c) => c !== null))
  return el
}

let menu: HTMLElement | null = null
export function closeMenu() {
  menu?.remove()
  menu = null
}
export function openMenu(anchor: HTMLElement, body: HTMLElement[]) {
  closeMenu()
  menu = h('div', { className: 'menu' }, ...body)
  // Keep the caret in the slide while choosing.
  menu.addEventListener('mousedown', (e) => e.preventDefault())
  menu.addEventListener('click', (e) => (e.target as HTMLElement).closest('button') && closeMenu())
  document.body.append(menu)
  const a = anchor.getBoundingClientRect()
  menu.style.top = `${a.bottom + 4}px`
  menu.style.left = `${Math.min(a.left, innerWidth - menu.offsetWidth - 8)}px`
}
addEventListener('pointerdown', (e) => menu && !menu.contains(e.target as Node) && closeMenu(), true)

const COLORS = [
  '#000000', '#404040', '#7f7f7f', '#bfbfbf', '#ffffff', '#1f6f78', '#2c5f9e', '#5b3f8c',
  '#b3382c', '#d9861a', '#f2c230', '#5a9a3c', '#2ba6a0', '#3d8fe0', '#8a63d2', '#d9508a',
  '#f6d5d1', '#fbe3c4', '#fdf2c5', '#dcedd0', '#d2eeec', '#d6e8fa', '#e5dcf6', '#f8d9e6',
]
export function colorMenu(anchor: HTMLElement, none: string, pick: (color: string) => void) {
  openMenu(anchor, [
    h('div', { className: 'colors' },
      h('button', { className: 'none', onclick: () => pick('') }, none),
      ...COLORS.map((c) => {
        const b = h('button', { title: c, onclick: () => pick(c) })
        b.style.background = c
        return b
      })),
  ])
}

export function dialog<T extends string>(message: string, buttons: [T, string][], input?: string): Promise<{ choice: T | null; value: string }> {
  return new Promise((resolve) => {
    const field = input === undefined ? null : (h('input', { type: 'text', value: input }) as HTMLInputElement)
    let choice: T | null = null
    const dlg = h('dialog', { className: 'modal' },
      h('form', { method: 'dialog' },
        h('p', {}, message), field,
        h('footer', {}, ...buttons.map(([id, label], i) =>
          h('button', { className: i === 0 ? 'main' : '', onclick: () => (choice = id) }, label))))) as HTMLDialogElement
    dlg.addEventListener('close', () => {
      dlg.remove()
      resolve({ choice, value: field?.value ?? '' })
    })
    document.body.append(dlg)
    dlg.showModal()
    field?.select()
  })
}

let toastTimer = 0
export function toast(message: string, error = false) {
  document.getElementById('toast')?.remove()
  document.body.append(h('div', { id: 'toast', role: error ? 'alert' : 'status', className: error ? 'error' : '' }, message))
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => document.getElementById('toast')?.remove(), error ? 7000 : 2600)
}
