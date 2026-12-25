// Drives the real app (WebView2) with real mouse and keyboard input.
// Usage: npm run app:debug && npm run e2e [-- --shots=folder] [--only=regex]
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=')
const shots = option('shots')
const only = new RegExp(option('only') ?? '')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmarpoint-e2e-'))
const deckPath = path.join(dir, 'デッキ.md')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==', 'base64')
fs.writeFileSync(path.join(dir, '図 1.png'), PNG)
const START = `---
marp: true
theme: default
---

# タイトル

最初の段落

- 項目A
- 項目B

---

## 二枚目

![w:100](<図 1.png>)

| a | b |
|---|---|
| 1 | 2 |

---

<!-- _class: lead -->
# Fit <!-- fit -->

$x^2$ を含む文
`
fs.writeFileSync(deckPath, START)

const port = await new Promise((r) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) })
})
const app = spawn(path.resolve('src-tauri/target/e2e/debug/mmarpoint.exe'), [deckPath], {
  env: { ...process.env, MMARPOINT_TEST_PICK: dir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'profile') },
})
const quit = (code) => {
  app.kill()
  setTimeout(() => {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch { console.log(`left behind: ${dir}`) }
    process.exit(code)
  }, 800)
}
process.on('unhandledRejection', (e) => { console.log(e); quit(1) })
process.on('uncaughtException', (e) => { console.log(e); quit(1) })
setTimeout(() => { console.log('FAIL overall time limit'); quit(1) }, 110_000)
let browser
for (let i = 0; !browser && i < 60; i++) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => new Promise((r) => setTimeout(r, 250)))
const page = browser.contexts()[0].pages()[0]
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (e) => errors.push(e.stack))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

const wait = (ms = 80) => page.waitForTimeout(ms)
const code = () => page.evaluate(() => {
  const c = document.querySelector('.cm-content')
  return (c.cmTile ?? c.cmView).view.state.doc.toString()
})
const el = (s) => page.locator(`#canvas ${s}`)
const ribbon = (name) => page.getByRole('tab', { name, exact: true }).click()
const tool = (title) => page.locator(`#ribbon button[title^="${title}"]`).click()
const blank = async () => { const b = await page.locator('#viewport').boundingBox(); await page.mouse.click(b.x + 8, b.y + 8) }
const thumb = (i) => page.locator('.thumb').nth(i)
const has = async (s) => { await wait(); const c = await code(); assert.ok(c.includes(s), `expected ${JSON.stringify(s)} in:\n${c}`) }
const lacks = async (s) => { await wait(); const c = await code(); assert.ok(!c.includes(s), `unexpected ${JSON.stringify(s)} in:\n${c}`) }
const shot = (n) => shots && page.screenshot({ path: path.join(shots, `${n}.png`), timeout: 4000 }).catch(() => console.log(`     no screenshot ${n}`))

let failed = 0
const test = async (name, fn) => {
  if (!only.test(name)) return
  const before = errors.length
  try {
    await fn()
    assert.deepEqual(errors.slice(before), [])
    console.log(`ok   ${name}`)
  } catch (e) {
    failed++
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 45).join('\n     ')}`)
    await shot(`fail-${failed}`)
    await page.keyboard.press('Escape').catch(() => {})
    await blank().catch(() => {})
  }
}

await page.waitForFunction(() => document.querySelectorAll('.thumb').length === 3)

await test('opens the file given on the command line', async () => {
  assert.match(await page.locator('.tabs .title').textContent(), /^デッキ\.md$/)
  await shot('1-open')
})
await test('typing on the slide rewrites the code live', async () => {
  await el('h1').click()
  await page.keyboard.press('End')
  await page.keyboard.type('追加*')
  await has('# タイトル追加\\*\n')
  await thumb(0).getByText('タイトル追加*').waitFor()
})
await test('typing in the code updates the slide live', async () => {
  await page.locator('.cm-line', { hasText: '最初の段落' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' **強い**')
  await wait()
  assert.equal(await el('p strong').textContent(), '強い')
})
await test('bold toggles on and off, and Japanese punctuation falls back to HTML', async () => {
  await el('li >> nth=0').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Control+b')
  await has('- **項目A**\n')
  await page.keyboard.press('Control+b')
  await has('- 項目A\n')
  await page.keyboard.press('End')
  await page.keyboard.type('「強調」')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Control+b')
  await page.keyboard.press('End')
  await blank()
  // `A**「` is not emphasis in CommonMark, so the tag is used instead.
  await has('- 項目A<strong>「強調」</strong>\n')
  assert.equal(await el('li strong').textContent(), '「強調」')
})
await test('Enter, Tab and Backspace edit lists', async () => {
  await el('li >> nth=1').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('項目C')
  await has('- 項目B\n- 項目C\n')
  await page.keyboard.press('Tab')
  await has('- 項目B\n  - 項目C\n')
  await page.keyboard.press('Shift+Tab')
  await has('- 項目B\n- 項目C\n')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('!')
  await has('- 項目C!\n\n---')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('リストの後')
  await has('- 項目C!\n\nリストの後\n')
  await page.keyboard.press('Enter')
  await blank()
  await has('- 項目C!\n\nリストの後\n\n---')
})
await test('undo and redo work from the slide', async () => {
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await lacks('リストの後')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+y')
  await has('リストの後')
})
await test('text colour is stored as a scoped class that Marp keeps', async () => {
  await el('h1').click()
  await tool('文字色')
  await page.locator('.colors button[title="#b3382c"]').click()
  await has('<span class="fg-b3382c">')
  await has('.fg-b3382c { color: #b3382c; }')
  await blank()
  assert.equal(await el('h1 span').evaluate((e) => getComputedStyle(e).color), 'rgb(179, 56, 44)')
})
await test('shapes: insert, drag, resize, type, undo as one step', async () => {
  await ribbon('挿入')
  await tool('図形')
  await page.getByText('角丸四角形').click()
  await wait()
  const b = await el('.mp1').boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 60, b.y + 60, { steps: 4 })
  await wait()
  const during = await code()
  await page.mouse.move(b.x + 150, b.y + 130, { steps: 8 })
  await wait()
  assert.notEqual(await code(), during, 'code follows the drag')
  await page.mouse.up()
  await wait()
  const a = await el('.mp1').boundingBox()
  assert.ok(Math.abs(a.x - b.x - (150 - b.width / 2)) < 8 && Math.abs(a.y - b.y - (130 - b.height / 2)) < 8, JSON.stringify([a, b]))
  const h = await page.locator('.handle[data-h="se"]').boundingBox()
  await page.mouse.move(h.x + 5, h.y + 5)
  await page.mouse.down()
  await page.mouse.move(h.x + 45, h.y + 25, { steps: 5 })
  await page.mouse.up()
  await wait()
  const c = await el('.mp1').boundingBox()
  assert.ok(Math.abs(c.width - a.width - 40) < 8, `${a.width} -> ${c.width}`)
  await page.keyboard.press('Control+z')
  await wait()
  assert.ok(Math.abs((await el('.mp1').boundingBox()).width - a.width) < 2, 'one undo reverts the whole resize')
  await el('.mp1').dblclick()
  await page.keyboard.type('図形の文字')
  await has('<div class="mp1">\n\n図形の文字\n\n</div>')
  await page.keyboard.press('Escape')
  await shot('2-shape')
})
await test('object ribbon, duplicate, nudge, delete', async () => {
  await ribbon('オブジェクト')
  await tool('塗りつぶし')
  await page.locator('.colors button[title="#d9861a"]').click()
  await has('background: #d9861a')
  await page.keyboard.press('Control+d')
  await has('.mp2 {')
  const x = (await el('.mp2').boundingBox()).x
  await page.keyboard.press('Shift+ArrowRight')
  await wait()
  assert.ok((await el('.mp2').boundingBox()).x > x)
  await page.keyboard.press('Delete')
  await lacks('mp2')
  await has('mp1')
})
await test('double-clicking empty space adds a text box', async () => {
  const s = await el('section').boundingBox()
  await page.mouse.dblclick(s.x + s.width * 0.75, s.y + s.height * 0.12)
  await page.keyboard.type('メモ')
  await has('<div class="mp2">\n\nメモ\n\n</div>')
  await blank()
})
await test('a block can be detached into a free box', async () => {
  const before = await el('li >> nth=0').boundingBox()
  await el('li >> nth=0').click()
  await ribbon('ホーム')
  await tool('編集中のブロック')
  await has('<div class="mp3">\n\n- 項目A')
  const after = await el('li >> nth=0').boundingBox()
  assert.ok(Math.abs(after.x - before.x) < 3 && Math.abs(after.y - before.y) < 25, JSON.stringify([before, after]))
  await blank()
  await page.keyboard.press('Control+z')
  await lacks('mp3')
})
await test('local images load, and an image paragraph is edited losslessly', async () => {
  await thumb(1).click()
  await wait(300)
  assert.equal(await el('img').evaluate((i) => i.naturalWidth), 5)
  const before = await code()
  await el('img').click()
  await blank()
  await wait()
  assert.equal(await code(), before)
})
await test('tables: edit cells, Tab, add rows and columns', async () => {
  await el('td >> nth=0').click()
  await page.keyboard.press('End')
  await page.keyboard.type('|x')
  await has('| 1\\|x | 2 |')
  await page.keyboard.press('Tab')
  await page.keyboard.type('0')
  await has('| 1\\|x | 20 |')
  await page.keyboard.press('Tab')
  await page.keyboard.type('new')
  await has('| new |   |')
  await ribbon('表')
  await tool('右に列')
  await wait()
  assert.equal(await el('th').count(), 3)
  await blank()
})
await test('fit comments and math survive editing', async () => {
  await thumb(2).click()
  await el('h1').click()
  await page.keyboard.press('End')
  await page.keyboard.type('ted')
  await has('# Fitted <!-- fit -->')
  await blank()
  await el('section > p').click({ position: { x: 60, y: 14 } })
  await blank()
  await has('\n$x^2$ を含む文')
})
await test('formula editor: insert at the caret, build visually, re-edit, delete', async () => {
  const dlg = page.locator('dialog.math')
  const tex = dlg.locator('textarea')
  const ok = () => dlg.locator('button.main').click()
  await ribbon('挿入')
  // The sentence with a formula is now edited as text.
  await el('section > p').click({ position: { x: 60, y: 14 } })
  await page.keyboard.press('End')
  await page.keyboard.type('と')
  await has('$x^2$ を含む文と')
  await tool('数式エディター')
  await dlg.locator('math-field').waitFor()
  await wait(300)
  await page.keyboard.type('1/2')
  await page.waitForFunction(() => /frac/.test(document.querySelector('dialog.math textarea').value))
  await page.keyboard.press('ArrowRight')
  await dlg.locator('.keys button[title="平方根"]').click()
  await page.keyboard.type('x')
  await wait(250)
  await shot('7-math')
  assert.match(await tex.inputValue(), /^\\frac\{?1\}?\{?2\}?\\sqrt\{x\}$/)
  await ok()
  await has('文と$\\frac')
  assert.equal(await el('p [data-mm-tex]').count(), 2)
  // Click a formula to change it, through the LaTeX field.
  await el('p [data-mm-tex] >> nth=0').click()
  assert.equal(await tex.inputValue(), 'x^2')
  await tex.fill('\\frac{')
  await wait(250)
  assert.ok(await dlg.locator('button.main').isDisabled(), 'a broken formula cannot be inserted')
  await tex.fill('y^3')
  await wait(250)
  assert.match(await dlg.locator('math-field').evaluate((m) => m.value), /y\^3/)
  await ok()
  await has('$y^3$ を含む文と$\\frac')
  await page.keyboard.press('Control+z')
  await has('$x^2$ を含む文と$\\frac')
  // A formula on its own line, from a template.
  await blank()
  await page.keyboard.press('Control+e')
  await dlg.getByRole('tab', { name: '公式' }).click()
  await wait(200)
  await shot('7-math-templates')
  await dlg.locator('.keys button[title="二次方程式の解"]').click()
  await wait(250)
  await ok()
  await has('$$\nx=')
  await el('p[data-mm-tex]').click()
  await dlg.getByText('この数式を削除').click()
  await lacks('$$')
  await el('p [data-mm-tex] >> nth=1').click()
  await dlg.waitFor()
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'detached' })
  await has('文と$\\frac')
})
await test('every palette button gives a formula Marp can show', async () => {
  await page.keyboard.press('Control+e')
  await page.locator('dialog.math').waitFor()
  const { count, bad } = await page.evaluate(async () => {
    const dlg = document.querySelector('dialog.math')
    const tex = dlg.querySelector('textarea')
    const bad = []
    let count = 0
    for (const tab of dlg.querySelectorAll('.cats button')) {
      tab.click()
      for (const b of dlg.querySelectorAll('.keys button')) {
        tex.value = ''
        tex.dispatchEvent(new Event('input'))
        b.click()
        const button = dlg.querySelector('button.main')
        // Enabled once checked and valid; broken ones stay disabled.
        for (let i = 0; i < 100 && button.disabled; i++) await new Promise((r) => setTimeout(r, 15))
        if (button.disabled || !b.querySelector('mjx-container') || /data-c="5C"/.test(b.innerHTML)) bad.push(`${b.title}: ${tex.value}`)
        count++
      }
    }
    return { count, bad }
  })
  await page.keyboard.press('Escape')
  assert.deepEqual(bad, [])
  assert.ok(count > 100)
})
await test('notes', async () => {
  await page.locator('#notes').click()
  await page.keyboard.type('話すこと')
  await has('<!--\n話すこと\n-->')
  assert.equal(await page.locator('#notes').inputValue(), '話すこと')
})
await test('slides: add from layout, reorder by drag, duplicate, delete', async () => {
  await ribbon('ホーム')
  await tool('レイアウト')
  await shot('3-layouts')
  await page.getByText('2 段組み').click()
  await page.keyboard.type('比較')
  await wait()
  assert.equal(await page.locator('.thumb').count(), 4)
  await has('# 比較')
  await blank()
  await ribbon('デザイン')
  for (const theme of ['gaia', 'uncover', 'default']) {
    await page.getByLabel('テーマ').selectOption(theme)
    await wait(200)
    const [title, left] = [await el('h1').boundingBox(), await el('.mp1').boundingBox()]
    assert.ok(title.y + title.height <= left.y + 2, `${theme}: title overlaps the columns`)
    await shot(`4-columns-${theme}`)
  }
  await ribbon('ホーム')
  await shot('4-columns')
  const a = await thumb(3).boundingBox()
  const t = await thumb(0).boundingBox()
  await page.mouse.move(a.x + 60, a.y + 30)
  await page.mouse.down()
  await page.mouse.move(a.x + 60, t.y + 5, { steps: 6 })
  await page.mouse.up()
  await wait()
  assert.match(await thumb(0).textContent(), /比較/)
  await page.keyboard.press('Control+z')
  await wait()
  assert.match(await thumb(3).textContent(), /比較/)
  await thumb(3).click()
  await page.keyboard.press('Delete')
  await wait()
  assert.equal(await page.locator('.thumb').count(), 3)
})
await test('list items and blocks are reordered by dragging, also onto another slide', async () => {
  await thumb(0).click()
  const dragGrip = async (from, kind, to) => {
    const b = await from.boundingBox()
    await page.mouse.move(b.x + 6, b.y + 10)
    const g = await page.locator(`.grip[data-kind="${kind}"]`).boundingBox()
    await page.mouse.move(g.x + 8, g.y + 11, { steps: 4 })
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 6 })
    await wait()
    await shot(`6-reorder-${kind}`)
  }
  const below = async (l) => { const b = await l.boundingBox(); return { x: b.x + 10, y: b.y + b.height + 1 } }
  const start = await code()
  await dragGrip(el('li >> nth=0'), 'item', await below(el('li >> nth=2')))
  await page.mouse.up()
  await has('- 項目B\n- 項目C!\n- 項目A<strong>')
  await page.keyboard.press('Control+z')
  await wait()
  assert.equal(await code(), start, 'one undo restores the order')
  await dragGrip(el('li >> nth=0'), 'item', await below(el('li >> nth=2')))
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await wait()
  assert.equal(await code(), start, 'Escape cancels')
  // Dropping above the title lands below it, so the title stays the title.
  const h = await el('h1').boundingBox()
  await dragGrip(el('section > p >> nth=-1'), 'block', { x: h.x + 10, y: h.y - 2 })
  await page.mouse.up()
  await has('</span>\n\nリストの後\n\n最初の段落')
  await page.keyboard.press('Control+z')
  // Into a text box.
  const m = await el('.mp2').boundingBox()
  await dragGrip(el('section > p >> nth=0'), 'block', { x: m.x + 20, y: m.y + m.height - 2 })
  await page.mouse.up()
  await has('メモ\n\n最初の段落 **強い**\n\n</div>')
  await page.keyboard.press('Control+z')
  const t = await thumb(1).boundingBox()
  await dragGrip(el('li >> nth=1'), 'item', { x: t.x + 70, y: t.y + 40 })
  await page.mouse.up()
  await wait()
  assert.match(await thumb(1).textContent(), /項目B/)
  assert.doesNotMatch(await thumb(0).textContent(), /項目B/)
  await page.keyboard.press('Control+z')
  await wait()
  assert.equal(await code(), start)
})
await test('text and images go anywhere while columns and other text stay put', async () => {
  await thumb(2).click()
  await ribbon('ホーム')
  await tool('レイアウト')
  await page.getByText('2 段組み').click()
  await page.keyboard.type('段')
  const cell = el('.mp1 [data-mm-e]')
  // Dragging over a column's text does not move the column.
  const col = await el('.mp1').boundingBox()
  const c = await cell.boundingBox()
  await page.mouse.move(c.x + 5, c.y + 8)
  await page.mouse.down()
  await page.mouse.move(c.x + 90, c.y + 60, { steps: 5 })
  await page.mouse.up()
  assert.deepEqual(await el('.mp1').boundingBox(), col)
  await page.keyboard.type('左1')
  await page.keyboard.press('Enter')
  await page.keyboard.type('左2')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('動かす文')
  await page.keyboard.press('Enter')
  await page.keyboard.type('残る文')
  await el('.mp2 [data-mm-e]').click()
  await page.keyboard.type('右')
  await blank()
  const near = (a, b, tol, what) => assert.ok(Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol, `${what}: ${JSON.stringify([a, b])}`)
  const spot = (text) => page.locator('#canvas').getByText(text, { exact: true }).evaluate((n) => {
    const g = document.createRange()
    g.selectNodeContents(n)
    const { x, y } = g.getBoundingClientRect()
    return { x, y }
  })
  const freeDrag = async (text, dx, dy) => {
    const at = await spot(text)
    await page.mouse.move(at.x + 5, at.y + 6)
    const g = await page.locator('.grip[data-kind="free"]').boundingBox()
    await page.mouse.move(g.x + 8, g.y + 11, { steps: 3 })
    await page.mouse.down()
    await page.keyboard.down('Alt')
    await page.mouse.move(g.x + 8 + dx, g.y + 11 + dy, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await wait()
  }
  await ribbon('デザイン')
  for (const theme of ['gaia', 'uncover', 'default']) {
    await page.getByLabel('テーマ').selectOption(theme)
    await wait(200)
    const texts = ['段', '左1', '左2', '残る文', '右', '動かす文']
    const before = Object.fromEntries(await Promise.all(texts.map(async (t) => [t, await spot(t)])))
    const source = await code()
    await freeDrag('動かす文', 230, 120)
    for (const t of texts.slice(0, 5)) near(await spot(t), before[t], 1, `${theme}: ${t} stays`)
    near(await spot('動かす文'), { x: before['動かす文'].x + 230, y: before['動かす文'].y + 120 }, 3, `${theme}: moved`)
    if (theme === 'default') await shot('9-free')
    await page.keyboard.press('Control+z')
    await wait()
    assert.equal(await code(), source, 'one undo')
    // The title too, and back into the text again.
    await freeDrag('段', 300, 30)
    for (const t of texts.slice(1)) near(await spot(t), before[t], 1, `${theme}: ${t} stays when the title moves`)
    await ribbon('オブジェクト')
    await tool('元の場所')
    await wait()
    near(await spot('段'), before['段'], 1, `${theme}: title returned`)
    await ribbon('デザイン')
  }
  // Images are dragged directly, then resized.
  await thumb(1).click()
  await wait(200)
  const table = await el('table').boundingBox()
  const img = await el('img').boundingBox()
  await page.mouse.move(img.x + 20, img.y + 20)
  await page.mouse.down()
  await page.mouse.move(img.x + 320, img.y + 60, { steps: 6 })
  await page.mouse.up()
  await wait(200)
  near(await el('img').boundingBox(), { x: img.x + 300, y: img.y + 40 }, 8, 'image moved')
  near(await el('table').boundingBox(), table, 1, 'table stays')
  assert.equal(await el('img').evaluate((i) => i.naturalWidth), 5)
  await shot('9-free-image')
  await page.keyboard.press('Control+z')
  await has('![w:100](<図 1.png>)')
  await thumb(3).click()
  await page.keyboard.press('Delete')
  await wait()
  assert.equal(await page.locator('.thumb').count(), 3)
})
await test('design tab changes theme, page numbers and slide class', async () => {
  await ribbon('デザイン')
  await page.getByLabel('テーマ').selectOption('gaia')
  await has('theme: gaia')
  await page.getByLabel('ページ番号').check()
  await has('paginate: true')
  await thumb(0).click()
  await page.getByLabel('スライドのスタイル').selectOption('invert')
  await has('<!-- _class: invert -->')
  await wait(200)
  await shot('5-design')
})
await test('slide show', async () => {
  await page.keyboard.press('F5')
  await wait(500)
  await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('#present').textContent(), /二枚目/)
  await page.keyboard.press('Escape')
  await wait(300)
  assert.ok(await page.locator('#present').isHidden())
})
await test('save writes exactly the code; exports work', async () => {
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => !document.querySelector('.tabs .title').textContent.startsWith('●')).catch(async () => { throw new Error('not saved: ' + await page.evaluate(() => document.querySelector('#toast, dialog')?.textContent)) })
  assert.equal(fs.readFileSync(deckPath, 'utf8').trimEnd(), (await code()).trimEnd())
  const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args])
  await assert.rejects(invoke('save_document', { path: deckPath, text: 'x', crlf: false, stamp: 'stale' }), /conflict/)
  assert.notEqual(fs.readFileSync(deckPath, 'utf8'), 'x')
  const target = (ext) => path.join(dir, `out.${ext}`)
  await ribbon('ファイル')
  // Watch the print sheet: auto-scaled headings must have a size when printing starts.
  await page.evaluate(() => {
    window.__fit = 0
    const sheet = document.getElementById('print')
    const timer = setInterval(() => {
      const all = [...sheet.querySelectorAll('h1')].map((h) => h.shadowRoot?.querySelector('marp-auto-scaling')?.shadowRoot?.querySelector('svg')?.getBoundingClientRect().height ?? 0)
      window.__fit = Math.max(window.__fit, ...all)
      if (window.__fit) clearInterval(timer)
    }, 5)
  })
  await tool('PDF に')
  await page.getByText('PDF を書き出しました').waitFor({ timeout: 12000 })
  await tool('1 つの HTML')
  await page.getByText('HTML を書き出しました').waitFor({ timeout: 10000 })
  assert.ok(await page.evaluate(() => window.__fit) > 100, 'fit heading was laid out')
  const pdf = fs.readFileSync(target('pdf'))
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length, 3, 'one page per slide')
  const html = fs.readFileSync(target('html'), 'utf8')
  assert.ok(html.includes('data:image/png;base64,') && !html.includes('data-mm-') && !html.includes('docimg'))
  if (shots) for (const e of ['pdf', 'html']) fs.copyFileSync(target(e), path.join(shots, `out.${e}`))
})
await test('settings apply at once, persist, and autosave respects other programs', async () => {
  await ribbon('設定')
  await shot('8-settings')
  await page.getByLabel('コード', { exact: true }).uncheck()
  assert.ok(await page.locator('#code').isHidden())
  await page.getByLabel('ノート', { exact: true }).uncheck()
  assert.ok(await page.locator('#notes').isHidden())
  await shot('8-settings-hidden')
  await page.getByLabel('コード', { exact: true }).check()
  await page.getByLabel('コードの文字サイズ').selectOption('18')
  assert.equal(await page.locator('.cm-content').evaluate((e) => getComputedStyle(e).fontSize), '18px')
  await page.getByLabel('折り返し').uncheck()
  assert.equal(await page.locator('.cm-lineWrapping').count(), 0)
  await page.getByLabel('並べ替えのつまみ').uncheck()
  await thumb(0).click()
  await el('h1').hover()
  assert.equal(await page.locator('.grip').count(), 0)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('mmarpoint.settings')))
  assert.deepEqual([stored.showNotes, stored.codeSize, stored.grips], [false, 18, false])

  await page.getByLabel('自動保存').check()
  await el('h1').click()
  await page.keyboard.press('End')
  await page.keyboard.type('自動')
  const saved = () => fs.readFileSync(deckPath, 'utf8')
  for (let i = 0; i < 40 && !saved().includes('自動'); i++) await wait(100)
  assert.ok(saved().includes('自動'))
  // The save does not interrupt typing.
  await page.keyboard.type('続き')
  await has('自動続き')
  for (let i = 0; i < 40 && !saved().includes('続き'); i++) await wait(100)
  assert.ok(saved().includes('自動続き'))
  await wait(200)
  fs.writeFileSync(deckPath, 'changed elsewhere')
  await page.keyboard.type('X')
  await page.getByText('自動保存を止めました').waitFor()
  assert.equal(saved(), 'changed elsewhere')
  await blank()
  await tool('すべての設定')
  await wait()
  assert.ok(await page.locator('#notes').isVisible())
  assert.ok(!(await page.getByLabel('自動保存').isChecked()))
})
await test('responsive with 100 slides', async () => {
  const big = path.join(dir, 'out.open')
  fs.writeFileSync(big, '---\nmarp: true\n---\n\n' + Array.from({ length: 100 }, (_, i) => `# S${i}\n\n- a **b**\n- c\n\n| a | b |\n|---|---|\n| 1 | 2 |`).join('\n\n---\n\n'))
  await ribbon('ファイル')
  await tool('開く')
  const leave = page.getByRole('button', { name: '保存しない' })
  if (await leave.isVisible({ timeout: 300 })) await leave.click()
  await page.waitForFunction(() => document.querySelectorAll('.thumb').length === 100)
  await el('h1').click()
  await page.keyboard.press('End')
  const t0 = Date.now()
  await page.keyboard.type('abcdefghijklmnopqrst')
  await has('# S0abcdefghijklmnopqrst')
  const spent = Date.now() - t0
  console.log(`     20 keystrokes on 100 slides: ${spent} ms`)
  assert.ok(spent < 4000)
})

console.log(failed ? `${failed} failed` : 'all passed')
quit(failed ? 1 : 0)
