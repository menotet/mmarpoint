// Checks a portable folder: settings are read from and written to its config folder.
// Usage: node tests/portable.mjs <folder with mmarpoint.exe>   (it is copied first)
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mmarpoint-portable-'))
const dir = path.join(tmp, '持ち運び 用')
fs.cpSync(process.argv[2], dir, { recursive: true })
fs.rmSync(path.join(dir, 'config'), { recursive: true, force: true })
const file = path.join(dir, 'config/settings.json')
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
const deck = path.join(tmp, 'a.md')
fs.writeFileSync(deck, '---\nmarp: true\n---\n\n# 起動確認\n')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check()) return; await sleep(50) } assert.fail(what) }
let app
setTimeout(() => { console.log('FAIL time limit'); app?.kill(); process.exit(1) }, 60_000).unref()

async function run(work) {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }
  delete env.WEBVIEW2_USER_DATA_FOLDER
  app = spawn(path.join(dir, 'mmarpoint.exe'), [deck], { env })
  let browser
  for (let i = 0; !browser && i < 80; i++) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => sleep(250))
  const page = browser.contexts()[0].pages()[0]
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForFunction(() => document.querySelector('#canvas h1')?.textContent === '起動確認')
  await work(page, browser)
  assert.deepEqual(errors, [])
  const gone = new Promise((r) => app.once('exit', r))
  app.kill()
  await gone
  await sleep(1500) // WebView2 lets go of its files
}

let code = 0
try {
  await run(async (page) => {
    await until(() => fs.existsSync(file) && read().codeSize === 13, 'config created')
    await page.getByRole('tab', { name: '設定' }).click()
    await page.getByLabel('コードの文字サイズ').selectOption('20')
    await page.getByLabel('ノート', { exact: true }).uncheck()
    await until(() => read().codeSize === 20 && read().showNotes === false, 'settings written')
    assert.ok(fs.existsSync(path.join(dir, 'config/webview')))
  })
  console.log('ok   config is created, and settings are saved in config/settings.json')
  // Edited by hand, with a byte order mark.
  fs.writeFileSync(file, `\ufeff${JSON.stringify({ ...read(), codeSize: 16 }, null, 2)}`)
  await run(async (page, browser) => {
    assert.equal(await page.locator('.cm-content').evaluate((e) => getComputedStyle(e).fontSize), '16px')
    assert.ok(await page.locator('#notes').isHidden())
    if (process.argv.includes('--audience')) {
      await page.keyboard.press('Alt+F5')
      await until(() => browser.contexts()[0].pages().some((p) => p.url().includes('audience')), 'second window')
      await page.keyboard.press('Escape')
      await until(() => !browser.contexts()[0].pages().some((p) => p.url().includes('audience')), 'closed')
    }
  })
  console.log('ok   settings are read back after a restart')
  fs.writeFileSync(file, '{ broken')
  await run(async (page) => {
    assert.ok(await page.locator('#notes').isVisible())
    assert.equal(fs.readFileSync(file, 'utf8'), '{ broken')
  })
  console.log('ok   a damaged file means defaults, and is not overwritten by starting')
} catch (e) {
  code = 1
  console.log(`FAIL ${e.message}`)
  app?.kill()
  await sleep(1500)
}
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch { console.log(`left behind: ${tmp}`) }
process.exit(code)
