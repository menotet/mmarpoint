// Puts the release exe into a folder and zips it. It has no config folder:
// the program creates one, so unpacking a new version over an old one keeps the settings.
// Usage: npm run app:portable   (builds first)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const out = path.resolve('src-tauri/target/portable')
const folder = path.join(out, 'mmarpoint')
const zip = path.join(out, `mmarpoint-${version}-portable.zip`)
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(folder, { recursive: true })
fs.copyFileSync('src-tauri/target/release/mmarpoint.exe', path.join(folder, 'mmarpoint.exe'))
fs.writeFileSync(path.join(folder, 'README.txt'), `mmarpoint ${version}

mmarpoint.exe を起動してください。インストールは不要です。

初めて起動すると、config フォルダーができ、設定はそこに保存されます。
AppData は使いません。別の場所や PC へ移すときは、
この mmarpoint フォルダーごとコピーしてください。

  config/settings.json  設定(アプリを閉じている間は、手でも編集できます)
  config/webview/       復元用の下書きなど、アプリの内部データ

Program Files など、書き込めない場所に置くと起動できません。
新しい版にするときは、このフォルダーに上書きしてください。設定は残ります。
`.replace(/\n/g, '\r\n'))
// Windows' own tar writes zip files.
execFileSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-a', '-cf', zip, 'mmarpoint'], { cwd: out })
console.log(zip)
