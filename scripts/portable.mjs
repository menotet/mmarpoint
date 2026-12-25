// Puts the release exe into a folder that keeps its settings beside it, and zips it.
// Usage: npm run app:portable   (builds first)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULTS } from '../src/settings.ts'

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const out = path.resolve('src-tauri/target/portable')
const folder = path.join(out, 'mmarpoint')
const zip = path.join(out, `mmarpoint-${version}-portable.zip`)
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(path.join(folder, 'config'), { recursive: true })
fs.copyFileSync('src-tauri/target/release/mmarpoint.exe', path.join(folder, 'mmarpoint.exe'))
fs.writeFileSync(path.join(folder, 'config/settings.json'), `${JSON.stringify(DEFAULTS, null, 2)}\n`)
fs.writeFileSync(path.join(folder, 'README.txt'), `mmarpoint ${version}

mmarpoint.exe を起動してください。インストールは不要です。

設定は config フォルダーに保存されます。別の場所や PC へ移すときは、
この mmarpoint フォルダーごとコピーしてください。

  config/settings.json  設定(アプリを閉じている間は、手でも編集できます)
  config/webview/       復元用の下書きなど、アプリの内部データ

config フォルダーがない場合や、書き込めない場所に置いた場合は、
設定は %LOCALAPPDATA%\\app.mmarpoint.editor に保存されます。
新しい版にするときは、mmarpoint.exe だけを置き換えてください。
`.replace(/\n/g, '\r\n'))
// Windows' own tar writes zip files.
execFileSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-a', '-cf', zip, 'mmarpoint'], { cwd: out })
console.log(zip)
