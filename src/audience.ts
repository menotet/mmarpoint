// The window the audience sees. It only shows what the presenter view sends.
import { browser } from '@marp-team/marp-core/browser'
import { emitTo, listen } from '@tauri-apps/api/event'

browser() // Marp's auto-scaling custom elements

const view = document.getElementById('present')!.appendChild(document.createElement('div'))
view.className = 'marpit'
const style = document.head.appendChild(document.createElement('style'))
let shown = ''

const send = (key: string) => void emitTo('main', 'audience-key', key)
addEventListener('keydown', (e) => {
  e.preventDefault()
  send(e.key)
})
addEventListener('click', () => send('ArrowRight'))
addEventListener('contextmenu', (e) => {
  e.preventDefault()
  send('ArrowLeft')
})

await listen<{ html: string; css: string; step: number }>('show', ({ payload: { html, css, step } }) => {
  if (style.textContent !== css) style.textContent = css
  if (shown !== html) view.innerHTML = shown = html
  view.querySelectorAll('[data-marpit-fragment]').forEach((f, i) => f.classList.toggle('mm-hidden', i >= step))
})
void emitTo('main', 'audience-ready')
