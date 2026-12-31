import { autocompletion, closeBrackets, closeBracketsKeymap, type CompletionContext } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands'
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, StateField, type Extension } from '@codemirror/state'
import {
  Decoration, drawSelection, dropCursor, EditorView, keymap, placeholder, showTooltip, ViewPlugin, type Command, type Tooltip,
} from '@codemirror/view'
import { classHighlighter, tags as t } from '@lezer/highlight'
import { mobile } from '../lib/api'
import { insertBlock, link, nextCell, setLines, TABLE, wrap } from './commands'
import { findPanel } from './find'
import { live, type LiveHost } from './live'

export interface EditorOptions { live: boolean; typewriter: boolean; dim: boolean; spell: boolean; blink: boolean }

export interface EditorHost extends LiveHost {
  changed: (state: EditorState) => void
  selected: () => void
  files: (files: File[]) => void
}

const styles = HighlightStyle.define([
  { tag: t.strong, class: 'cm-strong' },
  { tag: t.emphasis, class: 'cm-em' },
  { tag: t.strikethrough, class: 'cm-strike' },
  { tag: [t.processingInstruction, t.contentSeparator], class: 'cm-mark' },
])

const run = (f: (v: EditorView) => boolean): Command => (v) => f(v)
const keys = keymap.of([
  { key: 'Mod-b', run: run((v) => wrap(v, '**')) },
  { key: 'Mod-i', run: run((v) => wrap(v, '*')) },
  { key: 'Mod-`', run: run((v) => wrap(v, '`')) },
  { key: 'Mod-Shift-x', run: run((v) => wrap(v, '~~')) },
  { key: 'Mod-l', run: run(link) },
  ...([1, 2, 3, 4, 5, 6] as const).map((n) => ({ key: `Mod-${n}`, run: run((v) => setLines(v, `h${n}`)) })),
  { key: 'Mod-0', run: run((v) => setLines(v, 'p')) },
  { key: 'Mod-Shift-7', run: run((v) => setLines(v, 'number')) },
  { key: 'Mod-Shift-8', run: run((v) => setLines(v, 'bullet')) },
  { key: 'Mod-Shift-9', run: run((v) => setLines(v, 'task')) },
  { key: 'Mod-Shift-.', run: run((v) => setLines(v, 'quote')) },
  { key: 'Tab', run: (v) => nextCell(v) || indentMore(v), shift: (v) => nextCell(v, true) || indentLess(v) },
])

const SLASH: [string, string, string, (v: EditorView, from: number, to: number) => void][] = [
  ['标题 1', 'h1 biaoti', '#', (v) => setLines(v, 'h1')],
  ['标题 2', 'h2 biaoti', '##', (v) => setLines(v, 'h2')],
  ['标题 3', 'h3 biaoti', '###', (v) => setLines(v, 'h3')],
  ['任务清单', 'todo task renwu', '[ ]', (v) => setLines(v, 'task')],
  ['项目列表', 'list bullet liebiao', '-', (v) => setLines(v, 'bullet')],
  ['编号列表', 'ordered number bianhao', '1.', (v) => setLines(v, 'number')],
  ['引用', 'quote yinyong', '>', (v) => setLines(v, 'quote')],
  ['提示框', 'note callout tishi', '[!NOTE]', (v) => insertBlock(v, '> [!NOTE]\n> ¦')],
  ['表格', 'table biaoge', '| |', (v) => insertBlock(v, TABLE)],
  ['代码块', 'code daima', '```', (v) => insertBlock(v, '```¦\n\n```')],
  ['公式', 'math latex gongshi', '$$', (v) => insertBlock(v, '$$\n¦\n$$')],
  ['图表', 'mermaid diagram tubiao', 'mermaid', (v) => insertBlock(v, '```mermaid\nflowchart LR\n  A[¦开始¦] --> B[结束]\n```')],
  ['分隔线', 'hr divider fenge', '---', (v) => insertBlock(v, '---\n\n¦')],
  ['今天的日期', 'date today riqi', '日期', (v, from) => {
    const d = new Date()
    const s = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
    v.dispatch({ changes: { from, insert: s }, selection: { anchor: from + s.length } })
  }],
]

/** 行首输入 / 呼出插入菜单，支持中文、英文和拼音 */
function slash(ctx: CompletionContext) {
  const m = ctx.matchBefore(/^\s*\/[^\s/]*$/)
  if (!m) return null
  const from = m.from + m.text.indexOf('/')
  const q = m.text.trim().slice(1).toLowerCase()
  const options = SLASH.filter(([label, words]) => !q || label.toLowerCase().includes(q) || words.split(' ').some((w) => w.startsWith(q)))
  if (!options.length) return null
  return {
    from,
    filter: false,
    options: options.map(([label, , detail, apply]) => ({
      label,
      detail,
      apply: (v: EditorView, _c: unknown, a: number, b: number) => {
        v.dispatch({ changes: { from: a, to: b } })
        apply(v, a, a)
      },
    })),
  }
}

const BUBBLE: [string, string, (v: EditorView) => unknown][] = [
  ['<b>B</b>', '粗体 Ctrl+B', (v) => wrap(v, '**')],
  ['<i>I</i>', '斜体 Ctrl+I', (v) => wrap(v, '*')],
  ['<s>S</s>', '删除线 Ctrl+Shift+X', (v) => wrap(v, '~~')],
  ['<code>&lt;/&gt;</code>', '代码 Ctrl+`', (v) => wrap(v, '`')],
  ['', '', () => 0],
  ['H1', '标题 1 Ctrl+1', (v) => setLines(v, 'h1')],
  ['H2', '标题 2 Ctrl+2', (v) => setLines(v, 'h2')],
  ['H3', '标题 3 Ctrl+3', (v) => setLines(v, 'h3')],
  ['', '', () => 0],
  ['<svg viewBox="0 0 24 24"><path d="M10 6h10M10 12h10M10 18h10M4 6h.01M4 12h.01M4 18h.01"/></svg>', '列表 Ctrl+Shift+8', (v) => setLines(v, 'bullet')],
  ['<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>', '任务 Ctrl+Shift+9', (v) => setLines(v, 'task')],
  ['<svg viewBox="0 0 24 24"><path d="M5 5v14M10 7h9M10 12h9M10 17h6"/></svg>', '引用 Ctrl+Shift+.', (v) => setLines(v, 'quote')],
  ['<svg viewBox="0 0 24 24"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3A4.5 4.5 0 0 0 11 19.4l1-1"/></svg>', '链接 Ctrl+L', link],
]

/** 选中文字后浮出的格式条 */
const bubble = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    if (!tr.selection && !tr.docChanged) return value
    const r = tr.state.selection.main
    if (r.empty || tr.state.selection.ranges.length > 1 || !tr.state.sliceDoc(r.from, r.to).trim()) return null
    if (value && value.pos === r.from) return value
    return { pos: r.from, above: true, arrow: false, create: bubbleView }
  },
  provide: (f) => showTooltip.from(f),
})

function bubbleView(view: EditorView) {
  const dom = document.createElement('div')
  dom.className = 'bubble'
  for (const [html, title, act] of BUBBLE) {
    const b = document.createElement(title ? 'button' : 'span')
    if (title) {
      b.innerHTML = html
      b.title = title
      b.setAttribute('aria-label', title)
      b.onmousedown = (e) => {
        e.preventDefault()
        act(view)
      }
    }
    dom.append(b)
  }
  return { dom, offset: { x: -8, y: 8 } }
}

/** 专注：只保留光标所在段落的亮度 */
const dimmer = ViewPlugin.fromClass(
  class {
    deco
    constructor(v: EditorView) { this.deco = this.make(v) }
    update(u: { view: EditorView; docChanged: boolean; selectionSet: boolean }) {
      if (u.docChanged || u.selectionSet) this.deco = this.make(u.view)
    }
    make({ state }: EditorView) {
      let a = state.doc.lineAt(state.selection.main.head).number
      let b = a
      if (state.doc.line(a).text.trim()) {
        while (a > 1 && state.doc.line(a - 1).text.trim()) a--
        while (b < state.doc.lines && state.doc.line(b + 1).text.trim()) b++
      }
      const lines = Array.from({ length: Math.min(b - a + 1, 500) }, (_, i) => state.doc.line(a + i).from)
      return Decoration.set(lines.map((p) => Decoration.line({ class: 'cm-current' }).range(p)))
    }
  },
  { decorations: (p) => p.deco },
)

/** 打字机：当前行保持在窗口中部 */
const typewriter = EditorView.updateListener.of((u) => {
  if (!u.docChanged && !(u.selectionSet && u.transactions.some((x) => x.isUserEvent('select') && !x.isUserEvent('select.pointer')))) return
  const { view } = u
  view.requestMeasure({
    read: () => {
      const c = view.coordsAtPos(view.state.selection.main.head)
      const box = view.scrollDOM.getBoundingClientRect()
      return c ? c.top - box.top - box.height * 0.45 : 0
    },
    write: (d) => void (view.scrollDOM.scrollTop += d),
  })
})

const phrases = EditorState.phrases.of({ 'Go to line': '跳到行', go: '前往' })

export function createSetup(host: EditorHost) {
  const slot = new Compartment()
  const lock = new Compartment()
  const options = (o: EditorOptions): Extension => [
    o.live ? live(host) : EditorView.editorAttributes.of({ class: 'cm-source' }),
    o.typewriter ? [typewriter, EditorView.editorAttributes.of({ class: 'cm-typewriter' })] : [],
    o.dim ? [dimmer, EditorView.editorAttributes.of({ class: 'cm-dim' })] : [],
    EditorView.contentAttributes.of({ spellcheck: String(o.spell) }),
    // 光标默认常亮。手机上用系统自带的光标和选区手柄
    mobile ? [] : drawSelection({ cursorBlinkRate: o.blink ? 1200 : 0 }),
  ]
  const fixed: Extension = [
    history(),
    dropCursor(),
    closeBrackets(),
    autocompletion({ override: [slash], icons: false }),
    search({ top: true, createPanel: findPanel }),
    markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false }),
    syntaxHighlighting(styles),
    syntaxHighlighting(classHighlighter),
    EditorView.lineWrapping,
    placeholder('开始写作，或输入 / 插入内容'),
    phrases,
    bubble,
    keys,
    keymap.of([...closeBracketsKeymap, ...markdownKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
    EditorView.contentAttributes.of({ 'aria-label': '正文', autocorrect: 'off' }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) host.changed(u.state)
      if (u.docChanged || u.selectionSet) host.selected()
    }),
    EditorView.domEventHandlers({
      paste(e, view) {
        const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        const text = e.clipboardData?.getData('text/plain').trim() ?? ''
        if (files.length && !text) {
          host.files(files)
          e.preventDefault()
          return true
        }
        // 选中文字时粘贴网址，直接变成链接
        const r = view.state.selection.main
        if (!r.empty && /^https?:\/\/\S+$/.test(text)) {
          const label = view.state.sliceDoc(r.from, r.to)
          if (!label.includes('\n') && !/^https?:/.test(label)) {
            view.dispatch({ changes: { from: r.from, to: r.to, insert: `[${label}](${text})` }, userEvent: 'input.paste' })
            e.preventDefault()
            return true
          }
        }
        return false
      },
    }),
  ]
  return {
    slot,
    options,
    readonly: (on: boolean) => lock.reconfigure(EditorState.readOnly.of(on)),
    state: (doc: string, o: EditorOptions, readonly = false, anchor = 0) =>
      EditorState.create({ doc, selection: { anchor }, extensions: [slot.of(options(o)), lock.of(EditorState.readOnly.of(readonly)), fixed] }),
  }
}
export type Setup = ReturnType<typeof createSetup>
