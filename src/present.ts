// Full-screen slide show.
import { getCurrentWindow } from '@tauri-apps/api/window'
import * as canvas from './canvas'
import { store } from './store'

const stage = document.getElementById('present')!
let index = 0
let step = 0

const fragments = () => [...stage.querySelectorAll<HTMLElement>('[data-marpit-fragment]')]

function show(i: number, atEnd = false) {
  index = i
  const view = document.createElement('div')
  view.className = 'marpit'
  view.innerHTML = store.deck.slides[i].html
  stage.replaceChildren(view)
  step = atEnd ? fragments().length : 0
  reveal()
}
const reveal = () => fragments().forEach((f, i) => f.classList.toggle('mm-hidden', i >= step))

function advance(dir: 1 | -1) {
  const next = step + dir
  if (next >= 0 && next <= fragments().length) {
    step = next
    reveal()
  } else if (index + dir >= 0 && index + dir < store.deck.slides.length) show(index + dir, dir < 0)
}

export async function start(from: number) {
  canvas.finish()
  store.fresh()
  stage.hidden = false
  show(from)
  await getCurrentWindow().setFullscreen(true)
}

async function stop() {
  stage.hidden = true
  stage.replaceChildren()
  store.select(index)
  await getCurrentWindow().setFullscreen(false)
}

stage.addEventListener('click', () => advance(1))
stage.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  advance(-1)
})
addEventListener('keydown', (e) => {
  if (stage.hidden) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (e.key === 'Escape' || e.key === 'F5') void stop()
  else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) advance(1)
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) advance(-1)
  else if (e.key === 'Home') show(0)
  else if (e.key === 'End') show(store.deck.slides.length - 1)
}, true)
