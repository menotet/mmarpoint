// Ribbon: tabs of command groups. Rebuilt whenever the relevant state changes.
import { getDirective, getGlobal, insertFlow, setDirective, setGlobal, type Style } from './deck'
import * as canvas from './canvas'
import { openMathEditor } from './math'
import * as files from './files'
import * as thumbs from './thumbs'
import * as themes from './themes'
import { newDiagram, editDiagram } from './diagram'
import type { Arrangement } from './arrange'
import { start } from './present'
import { DEFAULTS, setSettings, settings, type Settings } from './settings'
import { store } from './store'
import { colorMenu, h, openMenu } from './ui'

const root = document.getElementById('ribbon')!
let tab = 'ホーム'
let last = ''

// ---- Building blocks ----

const btn = (label: string, title: string, run: (el: HTMLElement) => void, disabled = false, html?: string) => {
  const b = h('button', { title, disabled, onclick: (e: Event) => run(e.currentTarget as HTMLElement) }, html ? '' : label) as HTMLButtonElement
  if (html) b.innerHTML = html
  return b
}
const big = (icon: string, label: string, title: string, run: (el: HTMLElement) => void, disabled = false) => {
  const b = h('button', { className: 'big', title, disabled, onclick: (e: Event) => run(e.currentTarget as HTMLElement) }, h('i', { ariaHidden: 'true' }, icon), label)
  return b
}
const color = (label: string, title: string, none: string, pick: (c: string) => void, disabled = false) => {
  const b = btn(label, title, (el) => colorMenu(el, none, pick), disabled)
  b.className = 'swatch'
  return b
}
const group = (name: string, ...items: Node[]) => h('div', { className: 'group' }, h('div', {}, ...items), h('small', {}, name))
const select = (title: string, value: string, options: [string, string][], pick: (v: string) => void) => {
  const known = options.some(([v]) => v === value) ? options : [...options, [value, value] as [string, string]]
  const s = h('select', { title, ariaLabel: title, onchange: (e: Event) => pick((e.target as HTMLSelectElement).value) },
    ...known.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement
  s.value = value
  return s
}
const text = (title: string, value: string, set: (v: string) => void) =>
  h('input', { type: 'text', title, ariaLabel: title, value, placeholder: title, onchange: (e: Event) => set((e.target as HTMLInputElement).value) })
const menuItem = (label: string, run: () => void) => h('button', { onclick: run }, label)

const setHead = (key: string, value: string) => {
  canvas.finish()
  store.change(setGlobal(store.text, key, value))
}
const setSlide = (key: string, value: string) => {
  canvas.finish()
  store.editSlide((s) => setDirective(s, key, value))
}

// ---- Layouts ----

const box = (cls: string, l: number, t: number, w: number, hh: number) =>
  `.${cls} { position: absolute; left: ${l}px; top: ${t}px; width: ${w}px; height: ${hh}px; box-sizing: border-box; }\n`

function layouts(): [string, string, () => string][] {
  const { width: W, height: H } = store.deck
  const column = Math.round((W - 200) / 2)
  return [
    ['タイトル', '<rect x="20" y="20" width="60" height="7"/><rect x="30" y="32" width="40" height="4"/>', () => '<!-- _class: lead -->\n\n# \n\n## '],
    ['タイトルと本文', '<rect x="8" y="7" width="50" height="6"/><rect x="8" y="20" width="80" height="3"/><rect x="8" y="28" width="70" height="3"/><rect x="8" y="36" width="74" height="3"/>', () => '# \n\n- '],
    ['2 段組み', '<rect x="8" y="7" width="50" height="6"/><rect x="8" y="19" width="38" height="28"/><rect x="54" y="19" width="38" height="28"/>',
      () => `# \n\n<div class="mp1 col">\n\n- \n\n</div>\n\n<div class="mp2 col">\n\n- \n\n</div>\n\n<style scoped>\nsection { align-content: start; justify-content: flex-start; }\n${box('mp1', 80, 200, column, H - 270)}${box('mp2', 120 + column, 200, column, H - 270)}</style>`],
    ['タイトルのみ', '<rect x="8" y="7" width="50" height="6"/>', () => '# \n\n<style scoped>\nsection { align-content: start; justify-content: flex-start; }\n</style>'],
    ['表', '<rect x="8" y="7" width="50" height="6"/><path d="M8 20h84v26H8zM8 28h84M8 37h84M36 20v26M64 20v26" fill="none" stroke="#1f6f78"/>', () => `# \n\n${TABLE}`],
    ['白紙', '', () => ''],
  ]
}
const TABLE = '|   |   |   |\n| --- | --- | --- |\n|   |   |   |\n|   |   |   |'

function layoutMenu(anchor: HTMLElement) {
  openMenu(anchor, [h('div', { className: 'layouts' }, ...layouts().map(([name, art, make]) => {
    const b = h('button', { onclick: () => {
      thumbs.insertSlide(make())
      canvas.focusFirst()
    } })
    b.innerHTML = `<svg viewBox="0 0 100 56" fill="#1f6f78">${art}</svg>${name}`
    return b
  }))])
}

// ---- Shapes ----

const SHAPES: [string, Style][] = [
  ['□ 四角形', {}],
  ['▢ 角丸四角形', { 'border-radius': '18px' }],
  ['○ 楕円', { 'border-radius': '50%' }],
  ['▷ 矢印', { 'clip-path': 'polygon(0 25%, 65% 25%, 65% 0, 100% 50%, 65% 100%, 65% 75%, 0 75%)' }],
  ['△ 三角形', { 'clip-path': 'polygon(50% 0, 100% 100%, 0 100%)' }],
  ['― 線', { height: '4px' }],
]

const centred = (w: number, hh: number): Style => ({
  left: `${Math.round((store.deck.width - w) / 2)}px`, top: `${Math.round((store.deck.height - hh) / 2)}px`, width: `${w}px`,
})

function shapeMenu(anchor: HTMLElement) {
  openMenu(anchor, SHAPES.map(([label, extra]) => menuItem(label, () =>
    canvas.insertObject({
      ...centred(260, 150), height: '150px', background: '#1f6f78', color: '#ffffff',
      display: 'flex', 'flex-direction': 'column', 'justify-content': 'center', 'text-align': 'center', ...extra,
    }, ''))))
}

function insertBlock(md: string) {
  canvas.finish()
  store.editSlide((s) => insertFlow(s, md))
}

const SIZES = ['16', '20', '24', '28', '32', '40', '48', '60', '72', '96']
const sizeMenu = (el: HTMLElement) =>
  openMenu(el, [menuItem('標準', () => canvas.textStyle('fs', '')), ...SIZES.map((s) => menuItem(`${s} px`, () => canvas.textStyle('fs', `${s}px`)))])

const ARRANGE: [string, Arrangement][] = [
  ['左揃え', 'left'], ['左右中央揃え', 'center'], ['右揃え', 'right'], ['上揃え', 'top'], ['上下中央揃え', 'middle'], ['下揃え', 'bottom'],
  ['左右に等間隔', 'hspace'], ['上下に等間隔', 'vspace'],
]
const arrangeMenu = (el: HTMLElement) =>
  openMenu(el, ARRANGE.map(([label, how]) => {
    const item = menuItem(label, () => canvas.arrangeObjects(how)) as HTMLButtonElement
    item.disabled = how.endsWith('space') && canvas.state.count < 3
    if (item.disabled) item.title = '3 つ以上選ぶと使えます'
    return item
  }))

// ---- Settings ----

const RATIOS: [string, string][] = [['16:9', '16:9'], ['4:3', '4:3']]

function settingsPanel(): Node[] {
  const check = (label: string, key: keyof Settings, title: string) =>
    h('label', { title }, h('input', { type: 'checkbox', checked: settings[key], onchange: (e: Event) => setSettings({ [key]: (e.target as HTMLInputElement).checked }) }), label)
  return [
    group('表示',
      check('コード', 'showCode', '右側の Markdown を表示'),
      check('ノート', 'showNotes', '発表者ノートの欄を表示'),
      h('label', {}, 'コードの文字', select('コードの文字サイズ', String(settings.codeSize), [11, 12, 13, 14, 16, 18, 20, 24].map((n) => [String(n), `${n} px`]), (v) => setSettings({ codeSize: +v }))),
      check('折り返し', 'wrapCode', 'コードの長い行を折り返す')),
    group('編集',
      check('吸着', 'snap', 'ドラッグ中に中央や端へそろえる(Alt を押している間は逆になる)'),
      check('並べ替えのつまみ', 'grips', '本文の項目の左に ⠿ を表示'),
      check('自動保存', 'autosave', '保存先のあるファイルに、編集をすぐ書き込む(VS Code などとの同時編集に使う)')),
    group('新規作成の既定値',
      h('label', {}, 'テーマ', select('新規作成のテーマ', settings.newTheme, themes.options(), (v) => setSettings({ newTheme: v }))),
      h('label', {}, '比率', select('新規作成の比率', settings.newSize, RATIOS, (v) => setSettings({ newSize: v }))),
      check('ページ番号', 'newPaginate', '新しい資料にページ番号を付ける')),
    group('リセット', btn('初期設定に戻す', 'すべての設定を初期値に戻す', () => setSettings({ ...DEFAULTS, themes: settings.themes }))),
  ]
}

// ---- Tabs ----

function panels(): Record<string, () => Node[]> {
  const s = canvas.state.session
  const obj = canvas.objectStyle()
  const editing = !!s && !s.raw
  const flow = !!s && s.kind !== 'cell' && s.kind !== 'code'
  const slide = store.slideText
  const theme = getGlobal(store.text, 'theme') || 'default'

  const all: Record<string, () => Node[]> = {
    ファイル: () => [
      group('ファイル',
        big('＋', '新規', '新規作成 (Ctrl+N)', () => void files.newDeck()),
        big('↥', '開く', '開く (Ctrl+O)', () => void files.open()),
        big('↧', '保存', '上書き保存 (Ctrl+S)', () => void files.save()),
        big('⎘', '別名で保存', '名前を付けて保存 (Ctrl+Shift+S)', () => void files.save(true))),
      group('連携',
        big('⇄', 'VS Code で編集', 'このファイルを VS Code でも開き、両方の編集を同期する', () => void files.editInVscode())),
      group('書き出し',
        big('▤', 'PDF', 'PDF に書き出す', () => void files.exportPdf()),
        big('◇', 'HTML', '1 つの HTML ファイルに書き出す', () => void files.exportHtml())),
    ],
    ホーム: () => [
      group('元に戻す', btn('↶', '元に戻す (Ctrl+Z)', undo), btn('↷', 'やり直し (Ctrl+Y)', redo)),
      group('スライド',
        big('＋', '新しいスライド', 'レイアウトを選んで追加 (Ctrl+M)', layoutMenu),
        btn('複製', 'スライドを複製', thumbs.duplicateSlide),
        btn('削除', 'スライドを削除', thumbs.deleteSlide)),
      group('文字',
        btn('', '太字 (Ctrl+B)', () => canvas.format('bold'), !editing, '<b>B</b>'),
        btn('', '斜体 (Ctrl+I)', () => canvas.format('italic'), !editing, '<i>I</i>'),
        btn('', '下線 (Ctrl+U)', () => canvas.format('underline'), !editing, '<u>U</u>'),
        btn('', '取り消し線', () => canvas.format('strike'), !editing, '<s>S</s>'),
        btn('', 'コード', () => canvas.format('code'), !editing, '<code>&lt;&gt;</code>'),
        btn('サイズ▾', '文字サイズ', sizeMenu, !editing && !obj),
        color('A', '文字色', '標準の色', (c) => canvas.textStyle('fg', c), !editing && !obj)),
      group('段落',
        btn('大見出し', '見出し 1 (Ctrl+1)', () => canvas.blockType('# '), !flow),
        btn('中見出し', '見出し 2 (Ctrl+2)', () => canvas.blockType('## '), !flow),
        btn('小見出し', '見出し 3 (Ctrl+3)', () => canvas.blockType('### '), !flow),
        btn('本文', '本文 (Ctrl+0)', () => canvas.blockType(''), !flow),
        btn('• 箇条書き', '箇条書き', () => canvas.blockType('- '), !flow),
        btn('1. 番号', '番号付きリスト', () => canvas.blockType('1. '), !flow),
        btn('⇤', 'レベルを上げる (Shift+Tab)', () => canvas.shiftItem(-1), s?.kind !== 'li'),
        btn('⇥', 'レベルを下げる (Tab)', () => canvas.shiftItem(1), s?.kind !== 'li')),
      group('配置', btn('自由配置にする', '編集中のブロックを、ドラッグで動かせるボックスに変える', canvas.detachBlock, !flow || !!s?.placeholder)),
    ],
    挿入: () => [
      group('オブジェクト',
        big('T', 'テキスト', 'テキストボックス(スライドの余白をダブルクリックでも追加)', () => canvas.insertObject(centred(400, 60), '', true)),
        big('▧', '画像', '画像ファイルを挿入(貼り付け・ドロップも可)', () => void files.insertImage()),
        big('◯', '図形', '図形を挿入', shapeMenu),
        big('⧉', '作図', 'フローチャートなどを文字で書いて図にする (Mermaid)', () => void newDiagram())),
      group('本文',
        big('▦', '表', '3 × 3 の表を挿入', () => insertBlock(TABLE)),
        big('{ }', 'コード', 'コードブロックを挿入', () => insertBlock('```js\nconsole.log("Hello")\n```')),
        big('∑', '数式', '数式エディターを開く。文字の編集中は、その位置に入る (Ctrl+E)', () => void openMathEditor(canvas.newMath()))),
      group('背景画像',
        big('▣', '全面', '背景全体に画像を敷く', () => void files.backgroundImage('')),
        big('◧', '左半分', '左側に画像を置く', () => void files.backgroundImage('left')),
        big('◨', '右半分', '右側に画像を置く', () => void files.backgroundImage('right'))),
    ],
    デザイン: () => [
      group('全体',
        h('label', {}, 'テーマ', select('テーマ', theme, themes.options().some(([n]) => n === theme) ? themes.options() : [...themes.options(), [theme, `${theme}(未登録)`]], (v) => setHead('theme', v))),
        btn('テーマを追加', '自作の Marp テーマ(CSS ファイル)を登録して使う', () => void themes.add()),
        btn('登録を外す', 'このテーマを一覧から外す(CSS ファイルは残る)', () => themes.remove(theme), !themes.isOwn(theme)),
        h('label', {}, '比率', select('スライドの比率', getGlobal(store.text, 'size') || '16:9', RATIOS, (v) => setHead('size', v === '16:9' ? '' : v))),
        h('label', {}, h('input', { type: 'checkbox', checked: getGlobal(store.text, 'paginate') === 'true', onchange: (e: Event) => setHead('paginate', (e.target as HTMLInputElement).checked ? 'true' : '') }), 'ページ番号')),
      group('ヘッダーとフッター',
        text('ヘッダー', getGlobal(store.text, 'header'), (v) => setHead('header', v)),
        text('フッター', getGlobal(store.text, 'footer'), (v) => setHead('footer', v))),
      group('このスライド',
        h('label', {}, 'スタイル', select('スライドのスタイル', getDirective(slide, 'class'), [['', '標準'], ['lead', '中央 (lead)'], ['invert', '反転 (invert)'], ['lead invert', '中央 + 反転']], (v) => setSlide('class', v))),
        color('背景色', 'このスライドの背景色', '標準の色', (c) => setSlide('backgroundColor', c)),
        color('文字色', 'このスライドの文字色', '標準の色', (c) => setSlide('color', c))),
    ],
    スライドショー: () => [
      group('開始',
        big('▶', '最初から', '最初のスライドから (F5)', () => void start(0)),
        big('▷', '現在から', 'このスライドから (Shift+F5)', () => void start(store.current))),
      group('発表者ツール',
        h('label', { title: '手元にノート・次のスライド・経過時間を、もう一方の画面にスライドを表示 (Alt+F5)' },
          h('input', { type: 'checkbox', checked: settings.presenter, onchange: (e: Event) => setSettings({ presenter: (e.target as HTMLInputElement).checked }) }), '発表者ツールを使う')),
    ],
  }
  all.設定 = settingsPanel
  if (obj) {
    const num = (label: string, key: string) =>
      h('label', {}, label, h('input', {
        type: 'number', ariaLabel: label, value: String(Math.round(parseFloat(obj[key])) || ''),
        onchange: (e: Event) => {
          const v = (e.target as HTMLInputElement).value
          canvas.patchObject({ [key]: v && `${v}px` })
        },
      }))
    const info = canvas.objectState()
    const several = canvas.state.count > 1
    all.オブジェクト = () => [
      group('塗りと線',
        color('塗り', '塗りつぶし', 'なし', (c) => canvas.patchObject({ background: c })),
        color('枠線', '枠線の色', 'なし', (c) => canvas.patchObject({ border: c && `3px solid ${c}` })),
        color('文字', '文字色', '標準の色', (c) => canvas.patchObject({ color: c })),
        btn('サイズ▾', '文字サイズ', sizeMenu)),
      group('文字の配置',
        btn('左', '左揃え', () => canvas.patchObject({ 'text-align': 'left' })),
        btn('中央', '中央揃え', () => canvas.patchObject({ 'text-align': 'center' })),
        btn('右', '右揃え', () => canvas.patchObject({ 'text-align': 'right' }))),
      several ? group('位置とサイズ', h('span', {}, `${canvas.state.count} 個を選択中`)) : group('位置とサイズ', num('X', 'left'), num('Y', 'top'), num('幅', 'width'), num('高さ', 'height')),
      group('配置',
        btn('整列▾', several ? '選んだものどうしをそろえる' : 'スライドに対してそろえる(Shift を押しながらクリックで複数選択)', arrangeMenu, !!info?.locked),
        btn(info?.locked ? '固定を解除' : '固定', '段のように、ドラッグで動かない枠にする', canvas.toggleLock, info?.tag === 'img'),
        btn('文中に戻す', '元の場所の本文に戻す', canvas.returnToText, !info?.slot)),
      group('重なりと編集',
        btn('前面へ', '最前面へ移動', () => canvas.stack(true)),
        btn('背面へ', '最背面へ移動', () => canvas.stack(false)),
        ...(/\.svg$/i.test(canvas.selectedImage()?.src ?? '') ? [btn('図を編集', '作図で作った図を編集する(ダブルクリックでも可)', () => void editDiagram())] : []),
        btn('複製', '複製 (Ctrl+D)', () => canvas.copyObject() && canvas.pasteObject()),
        btn('削除', '削除 (Delete)', canvas.deleteObject)),
    ]
  }
  if (s?.kind === 'cell')
    all.表 = () => [
      group('行', btn('下に追加', '下に行を追加', () => canvas.table('row')), btn('削除', 'この行を削除', () => canvas.table('delrow'))),
      group('列', btn('右に追加', '右に列を追加', () => canvas.table('col')), btn('削除', 'この列を削除', () => canvas.table('delcol'))),
    ]
  return all
}

export function undo() {
  canvas.finish()
  store.undo()
}
export function redo() {
  canvas.finish()
  store.redo()
}
export const newSlide = () => {
  thumbs.insertSlide('# \n\n- ')
  canvas.focusFirst()
}

export function render() {
  const s = canvas.state.session
  const slide = store.slideText
  // Skip rebuilding while nothing shown has changed, so inputs keep focus.
  const key = JSON.stringify([
    tab, s && [s.kind, s.raw, !!s.placeholder], canvas.objectStyle(), canvas.state.selected, canvas.state.count, canvas.selectedImage()?.src, themes.options(), canvas.objectState()?.locked, store.deck.width,
    ...['theme', 'size', 'paginate', 'header', 'footer'].map((k) => getGlobal(store.text, k)), getDirective(slide, 'class'), files.docName(), store.modified, settings,
  ])
  if (key === last) return
  last = key
  const all = panels()
  if (!all[tab]) {
    tab = 'ホーム'
    last = ''
  }
  const contextual = new Set(['オブジェクト', '表'])
  const show = (name: string) => {
    tab = name
    render()
  }
  root.replaceChildren(
    h('div', { className: 'tabs', role: 'tablist' },
      ...Object.keys(all).map((name) => {
        const t = h('button', { role: 'tab', className: contextual.has(name) ? 'context' : '', onclick: () => show(name) }, name)
        t.setAttribute('aria-selected', String(name === tab))
        return t
      }),
      h('span', { className: 'title' }, `${store.modified ? '● ' : ''}${files.docName()}`)),
    h('div', { className: 'panel' }, ...all[tab]()),
  )
}

// Buttons must not take focus from the text being edited.
root.addEventListener('mousedown', (e) => {
  if (!(e.target as HTMLElement).closest('input, select')) e.preventDefault()
  else canvas.finish()
})
