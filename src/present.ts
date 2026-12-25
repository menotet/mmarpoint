// Slide show: full-screen, or a presenter view here with the slides in a second window.
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import * as canvas from './canvas'
import { setSettings, settings } from './settings'
import { store } from './store'
import { h, toast } from './ui'

const plain = document.getElementById('present')!
const desk = document.getElementById('presenter')!
let mode: 'off' | 'plain' | 'presenter' = 'off'
let index = 0
let step = 0

// ---- Presenter view ----

const view = () => h('div', { className: 'marpit' })
const now = h('div', { className: 'now', title: 'クリックで次へ' }, view())
const next = h('div', { className: 'next', title: 'クリックで次へ' }, view())
const notes = h('div', { className: 'notes', tabIndex: 0 })
const position = h('b')
const elapsed = h('b', { className: 'elapsed' })
const clock = h('span')
const button = (label: string, title: string, run: () => void) => h('button', { title, onclick: run }, label)
const pauseButton = button('一時停止', '経過時間を止める / 再開する', () => {
  if (startedAt) [spent, startedAt] = [spent + Date.now() - startedAt, 0]
  else startedAt = Date.now()
  tick()
})
desk.append(
  h('header', {}, elapsed, pauseButton, button('リセット', '経過時間を 0 に戻す', () => {
    spent = 0
    if (startedAt) startedAt = Date.now()
    tick()
  }), clock, h('span', { className: 'gap' }), button('終了', '発表を終える (Esc)', () => void stop())),
  h('div', { className: 'slides' }, now, h('footer', {}, button('◀', '前へ (←)', () => advance(-1)), position, button('▶', '次へ (→)', () => advance(1)))),
  h('div', { className: 'side' }, h('small', {}, '次のスライド'), next,
    h('small', { className: 'bar' }, 'ノート', h('span', { className: 'gap' }),
      button('A−', 'ノートの文字を小さく', () => setSettings({ noteSize: Math.max(12, settings.noteSize - 3) })),
      button('A+', 'ノートの文字を大きく', () => setSettings({ noteSize: Math.min(60, settings.noteSize + 3) }))),
    notes),
)
now.addEventListener('click', () => advance(1))
next.addEventListener('click', () => advance(1))

let startedAt = 0
let spent = 0
let timer = 0
function tick() {
  const s = Math.floor((spent + (startedAt ? Date.now() - startedAt : 0)) / 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  elapsed.textContent = `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
  clock.textContent = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
  pauseButton.textContent = startedAt ? '一時停止' : '再開'
  notes.style.fontSize = `${settings.noteSize}px`
}

// ---- Both ----

const stage = () => (mode === 'presenter' ? (now.firstElementChild as HTMLElement) : plain)
const fragments = () => [...stage().querySelectorAll<HTMLElement>('[data-marpit-fragment]')]

function show(i: number, atEnd: boolean | number = false) {
  const { slides } = store.deck
  index = Math.max(0, Math.min(i, slides.length - 1))
  if (mode === 'presenter') {
    stage().innerHTML = slides[index].html
    const after = slides[index + 1]
    next.firstElementChild!.innerHTML = after?.html ?? ''
    next.dataset.end = after ? '' : '最後のスライドです'
    for (const el of [now, next]) el.style.aspectRatio = `${store.deck.width} / ${store.deck.height}`
    const text = slides[index].notes.join('\n\n')
    if (notes.textContent !== (text || 'ノートはありません')) {
      notes.textContent = text || 'ノートはありません'
      notes.scrollTop = 0
    }
    notes.classList.toggle('none', !text)
    position.textContent = `${index + 1} / ${slides.length}`
  } else {
    const el = view()
    el.innerHTML = slides[index].html
    plain.replaceChildren(el)
  }
  const count = fragments().length
  step = typeof atEnd === 'number' ? Math.min(atEnd, count) : atEnd ? count : 0
  reveal()
}
function reveal() {
  fragments().forEach((f, i) => f.classList.toggle('mm-hidden', i >= step))
  if (mode === 'presenter') void emitTo('audience', 'show', { html: store.deck.slides[index].html, css: store.deck.css, step })
}

function advance(dir: 1 | -1) {
  const target = step + dir
  if (target >= 0 && target <= fragments().length) {
    step = target
    reveal()
  } else if (index + dir >= 0 && index + dir < store.deck.slides.length) show(index + dir, dir < 0)
}

/** The deck changed, e.g. in another editor: keep the place. */
export function refresh() {
  if (mode !== 'off') show(index, step)
}

export async function start(from: number, presenter = settings.presenter) {
  if (mode !== 'off') return
  canvas.finish()
  store.fresh()
  mode = presenter ? 'presenter' : 'plain'
  document.body.classList.add('presenting')
  if (!presenter) {
    plain.hidden = false
    show(from)
    return getCurrentWindow().setFullscreen(true)
  }
  desk.hidden = false
  spent = 0
  startedAt = Date.now()
  tick()
  timer = window.setInterval(tick, 250)
  show(from)
  try {
    if (await invoke<boolean>('open_audience')) await getCurrentWindow().setFullscreen(true)
    if (mode !== 'presenter') await invoke('close_audience') // ended meanwhile
  } catch (e) {
    toast(`発表画面を開けませんでした: ${e}`, true)
    await stop()
  }
}

async function stop() {
  if (mode === 'off') return
  const was = mode
  mode = 'off'
  clearInterval(timer)
  document.body.classList.remove('presenting')
  plain.hidden = desk.hidden = true
  plain.replaceChildren()
  store.select(index)
  if (was === 'presenter') await invoke('close_audience').catch(() => {})
  await getCurrentWindow().setFullscreen(false)
}

plain.addEventListener('click', () => advance(1))
for (const el of [plain, desk])
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    advance(-1)
  })

function key(k: string) {
  if (k === 'Escape' || k === 'F5') void stop()
  else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) advance(1)
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) advance(-1)
  else if (k === 'Home') show(0)
  else if (k === 'End') show(store.deck.slides.length - 1)
}
addEventListener('keydown', (e) => {
  if (mode === 'off' || document.querySelector('dialog[open]')) return
  e.preventDefault()
  e.stopImmediatePropagation()
  key(e.key)
}, true)

void listen('audience-ready', () => mode === 'presenter' && reveal())
void listen<string>('audience-key', ({ payload }) => mode === 'presenter' && key(payload))
void listen('audience-closed', () => mode === 'presenter' && void stop())
