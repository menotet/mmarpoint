// Formula editor: type visually, pick from a palette, or write LaTeX. The
// preview is rendered by Marp itself, so it is exactly what the slide shows.
import type { MathfieldElement } from 'mathlive'
import type { MathTarget } from './canvas'
import { getGlobal } from './deck'
import { renderer, store } from './store'
import { h } from './ui'

/** [label for tooltips, LaTeX to insert, LaTeX to show if different]. `#?` is an empty slot, `#@` the selection. */
type Key = [string, string, string?]

const symbols = (list: string): Key[] => list.split(' ').map((s) => [s.replace('\\', ''), s])
const MATRIX = (env: string) => `\\begin{${env}}#? & #? \\\\ #? & #?\\end{${env}}`

const PALETTE: [string, Key[], named?: boolean][] = [
  ['よく使う', [
    ['分数', '\\frac{#@}{#?}', '\\frac{a}{b}'], ['べき乗', '#@^{#?}', 'x^n'], ['添字', '#@_{#?}', 'x_n'], ['添字とべき乗', '#@_{#?}^{#?}', 'x_i^n'],
    ['平方根', '\\sqrt{#@}', '\\sqrt{x}'], ['n 乗根', '\\sqrt[#?]{#@}', '\\sqrt[n]{x}'], ['かっこ', '\\left(#@\\right)', '(x)'], ['絶対値', '\\left\\vert #@\\right\\vert', '\\vert x\\vert'],
    ['総和', '\\sum_{#?}^{#?}', '\\sum_{i=1}^{n}'], ['総乗', '\\prod_{#?}^{#?}', '\\prod_{i=1}^{n}'], ['定積分', '\\int_{#?}^{#?}', '\\int_a^b'], ['極限', '\\lim_{#?\\to #?}', '\\lim_{x\\to 0}'],
    ['微分', '\\frac{d#?}{d#?}', '\\frac{dy}{dx}'], ['偏微分', '\\frac{\\partial #?}{\\partial #?}', '\\frac{\\partial f}{\\partial x}'],
    ['ベクトル', '\\vec{#@}', '\\vec{a}'], ['平均', '\\overline{#@}', '\\overline{x}'], ['推定値', '\\hat{#@}', '\\hat{y}'],
    ['文字列', '\\text{#?}', '\\text{abc}'],
    ...symbols('\\times \\div \\pm \\cdot \\leq \\geq \\neq \\approx \\infty \\pi \\theta \\to'),
  ]],
  ['行列・場合分け', [
    ['行列 ( )', MATRIX('pmatrix'), '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}'], ['行列 [ ]', MATRIX('bmatrix'), '\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}'],
    ['行列式', MATRIX('vmatrix'), '\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}'],
    ['3×3 行列', '\\begin{pmatrix}#? & #? & #? \\\\ #? & #? & #? \\\\ #? & #? & #?\\end{pmatrix}', '\\begin{pmatrix}a&b&c\\\\d&e&f\\\\g&h&i\\end{pmatrix}'],
    ['列ベクトル', '\\begin{pmatrix}#? \\\\ #?\\end{pmatrix}', '\\begin{pmatrix}x\\\\y\\end{pmatrix}'],
    ['場合分け', '\\begin{cases}#? & #? \\\\ #? & #?\\end{cases}', '\\begin{cases}a&x>0\\\\b&x\\le 0\\end{cases}'],
    ['等号でそろえた 2 行', '\\begin{aligned}#? &= #? \\\\ &= #?\\end{aligned}', '\\begin{aligned}y&=a\\\\&=b\\end{aligned}'],
  ]],
  ['ギリシャ文字', symbols('\\alpha \\beta \\gamma \\delta \\epsilon \\varepsilon \\zeta \\eta \\theta \\iota \\kappa \\lambda \\mu \\nu \\xi \\pi \\rho \\sigma \\tau \\upsilon \\phi \\varphi \\chi \\psi \\omega \\Gamma \\Delta \\Theta \\Lambda \\Xi \\Pi \\Sigma \\Phi \\Psi \\Omega')],
  ['記号', symbols('+ - \\times \\div \\pm \\mp \\cdot \\ast \\oplus \\otimes = \\neq < > \\leq \\geq \\ll \\gg \\approx \\equiv \\sim \\propto \\in \\notin \\ni \\subset \\subseteq \\supset \\cup \\cap \\emptyset \\forall \\exists \\neg \\land \\lor \\to \\gets \\leftrightarrow \\Rightarrow \\Leftrightarrow \\mapsto \\partial \\nabla \\infty \\int \\iint \\oint \\sum \\prod \\angle \\perp \\parallel \\therefore \\because \\ldots \\cdots \\vdots \\ddots \\mathbb{R} \\mathbb{N} \\mathbb{Z} \\mathbb{Q} \\mathbb{C} \\hbar \\ell \\circ')],
  ['関数', [
    ...symbols('\\sin \\cos \\tan \\arcsin \\arccos \\arctan \\sinh \\cosh \\log \\ln \\exp \\max \\min \\det \\gcd'),
    ['底つき対数', '\\log_{#?}', '\\log_{a}'], ['最大化', '\\max_{#?}', '\\max_{x}'], ['最小化する引数', '\\operatorname*{arg\\,min}_{#?}', '\\operatorname*{arg\\,min}_{x}'],
    ['確率', 'P\\left(#?\\mid #?\\right)', 'P(A\\mid B)'], ['ノルム', '\\left\\Vert #@\\right\\Vert', '\\Vert x\\Vert'],
  ]],
  ['公式', [
    ['二次方程式の解', 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}'], ['三平方の定理', 'a^2+b^2=c^2'], ['オイラーの公式', 'e^{i\\theta}=\\cos\\theta+i\\sin\\theta'],
    ['微分の定義', "f'(x)=\\lim_{h\\to 0}\\frac{f(x+h)-f(x)}{h}"], ['テイラー展開', 'f(x)=\\sum_{n=0}^{\\infty}\\frac{f^{(n)}(a)}{n!}(x-a)^n'],
    ['平均', '\\bar{x}=\\frac{1}{n}\\sum_{i=1}^{n}x_i'], ['分散', '\\sigma^2=\\frac{1}{n}\\sum_{i=1}^{n}(x_i-\\bar{x})^2'],
    ['正規分布', 'f(x)=\\frac{1}{\\sqrt{2\\pi\\sigma^2}}\\exp\\left(-\\frac{(x-\\mu)^2}{2\\sigma^2}\\right)'], ['ベイズの定理', 'P(A\\mid B)=\\frac{P(B\\mid A)P(A)}{P(B)}'],
    ['運動方程式', 'F=ma'], ['質量とエネルギー', 'E=mc^2'], ['フーリエ変換', '\\hat{f}(\\xi)=\\int_{-\\infty}^{\\infty}f(x)e^{-2\\pi ix\\xi}\\,dx'],
  ], true],
]

/** MathLive has a few commands of its own that Marp does not know. */
const portable = (tex: string) =>
  tex
    .replace(/\\placeholder(?:\[[^\]]*\])?\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, inner) => `{${inner}}`)
    .replace(/\{\{\}\}/g, '{}')
    .replace(/\\(exponentialE|imaginaryI|differentialD)(?![a-zA-Z])\s?/g, (_, c) => ({ exponentialE: 'e', imaginaryI: 'i', differentialD: 'd' })[c as string]!)

const faces = new Map<string, string>()
const face = (tex: string) => {
  if (!faces.has(tex)) faces.set(tex, renderer.math(tex, false).html)
  return faces.get(tex)!
}

async function mathField(): Promise<MathfieldElement> {
  const [{ MathfieldElement }] = await Promise.all([import('mathlive'), import('mathlive/fonts.css')])
  MathfieldElement.fontsDirectory = null // bundled by the stylesheet above
  MathfieldElement.soundsDirectory = null
  const field = new MathfieldElement()
  field.mathVirtualKeyboardPolicy = 'manual'
  field.popoverPolicy = 'off' // would open underneath the dialog
  field.smartFence = true
  return field
}

let opening = false

export async function openMathEditor(target: MathTarget) {
  if (opening || document.querySelector('dialog[open]')) return
  opening = true
  let field: MathfieldElement
  try {
    field = await mathField()
  } finally {
    opening = false
  }
  const math = getGlobal(store.text, 'math')
  const head = math ? `---\nmath: ${math}\n---\n` : ''
  const source = h('textarea', { id: 'math-tex', value: target.tex, spellcheck: false, placeholder: '\\frac{1}{2}' }) as HTMLTextAreaElement
  const preview = h('div', { className: 'preview', ariaLabel: 'プレビュー' })
  const note = h('div', { className: 'note', role: 'status' })
  const submit = h('button', { className: 'main', type: 'submit' }, target.isNew ? '挿入' : '更新') as HTMLButtonElement
  let inline = target.inline
  let result: string | null = null

  let timer = 0
  const check = () => {
    clearTimeout(timer)
    const tex = source.value.trim()
    const { html, error } = tex ? renderer.math(tex, !inline, head) : { html: '', error: false }
    // Marp's sanitised output, as shown on the slide.
    preview.innerHTML = html
    preview.classList.toggle('error', error)
    note.classList.toggle('error', error)
    note.textContent = error
      ? 'この数式は正しく表示できません。かっこの対応やコマンド名を確認してください。'
      : /\{\s*\}/.test(tex) ? '空欄が残っています。クリックするか Tab キーで移動して入力できます。' : '「/」で分数、「^」でべき乗、「_」で添字。sqrt、alpha、sum などの名前も使えます。'
    submit.disabled = !tex || error
    return !submit.disabled
  }
  const later = () => {
    clearTimeout(timer)
    submit.disabled = true // until the new text has been checked
    timer = window.setTimeout(check, 30)
  }
  field.addEventListener('input', () => {
    source.value = portable(field.getValue('latex'))
    later()
  })
  source.addEventListener('input', () => {
    field.setValue(source.value, { silenceNotifications: true })
    later()
  })

  const keys = h('div', { className: 'keys' })
  const cats = h('div', { className: 'cats', role: 'tablist' })
  const show = (index: number) => {
    const [, list, named] = PALETTE[index]
    ;[...cats.children].forEach((c, i) => c.setAttribute('aria-selected', String(i === index)))
    keys.replaceChildren(...list.map(([title, tex, shown]) => {
      const b = h('button', { type: 'button', title, className: named ? 'named' : '', onclick: () => {
        field.insert(tex, { focus: true, format: 'latex', selectionMode: tex.includes('#') ? 'placeholder' : 'after' })
        source.value = portable(field.getValue('latex'))
        later()
      } })
      b.innerHTML = face(shown ?? tex)
      if (named) b.prepend(title)
      return b
    }))
    keys.scrollTop = 0
  }
  cats.append(...PALETTE.map(([name], i) => h('button', { type: 'button', role: 'tab', onclick: () => show(i) }, name)))
  // Palette clicks leave the caret in the formula.
  for (const el of [cats, keys]) el.addEventListener('mousedown', (e) => e.preventDefault())

  const place = (label: string, value: boolean) =>
    h('label', {}, h('input', { type: 'radio', name: 'where', checked: inline === value, onchange: () => {
      inline = value
      check()
    } }), ` ${label}`)

  const dlg = h('dialog', { className: 'modal math', ariaLabel: '数式エディター' },
    h('form', { method: 'dialog' },
      h('h2', {}, target.isNew ? '数式を挿入' : '数式を編集'),
      cats, keys,
      h('label', {}, '数式'), field,
      h('label', { htmlFor: 'math-tex' }, 'LaTeX'), source,
      h('label', {}, 'スライドでの表示'), preview, note,
      h('footer', {},
        h('div', { className: 'where' },
          ...(target.choice ? [place('文の中に入れる', true), place('独立した行にする', false)] : []),
          target.isNew ? null : h('button', { type: 'button', className: 'danger', onclick: () => close('') }, 'この数式を削除')),
        h('button', { type: 'button', onclick: () => close(null) }, 'キャンセル'),
        submit))) as HTMLDialogElement

  const close = (value: string | null) => {
    result = value
    dlg.close()
  }
  dlg.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault()
    if (check()) close(source.value.trim())
  })
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return
    if (e.ctrlKey || e.target === field) {
      e.preventDefault()
      e.stopPropagation()
      if (check()) close(source.value.trim())
    }
  }, true)
  // Escape belongs to the dialog, not to MathLive's LaTeX mode.
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    close(null)
  }, true)
  dlg.addEventListener('close', () => {
    clearTimeout(timer)
    dlg.remove()
    if (result !== null && result !== target.tex) target.apply(result, inline)
  })
  document.body.append(dlg)
  show(0)
  dlg.showModal()
  field.setValue(target.tex, { silenceNotifications: true })
  check()
  field.focus()
}
