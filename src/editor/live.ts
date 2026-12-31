/**
 * 所见即所得：标记只在光标靠近时显示，其余时间直接呈现排版效果。
 * 文档内容始终是原始 Markdown，这里只添加显示层装饰。
 */
import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { frontMatter, render } from '../lib/markdown'
import { diagram, loadImage, math } from '../lib/rich'

export interface LiveHost {
  path: () => string | null
  remoteImages: () => boolean
  openLink: (href: string) => void
}

const refresh = StateEffect.define<null>()
const hide = Decoration.replace({})

class Bullet extends WidgetType {
  eq() { return true }
  toDOM() {
    const s = document.createElement('span')
    s.className = 'cm-bullet'
    return s
  }
}

class Check extends WidgetType {
  constructor(readonly on: boolean) { super() }
  eq(o: Check) { return o.on === this.on }
  toDOM(view: EditorView) {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'check'
    box.checked = this.on
    box.setAttribute('aria-label', '完成')
    box.onmousedown = (e) => e.preventDefault()
    box.onclick = (e) => {
      e.preventDefault()
      toggleTask(view, view.state.doc.lineAt(view.posAtDOM(box)).number)
    }
    return box
  }
  ignoreEvent() { return true }
}

export function toggleTask(view: EditorView, line: number) {
  if (line > view.state.doc.lines) return
  const l = view.state.doc.line(line)
  const m = /^[\s>]*(?:[-+*]|\d+[.)])\s+\[([ xX])\]/.exec(l.text)
  if (!m) return
  const at = l.from + m[0].length - 2
  view.dispatch({ changes: { from: at, to: at + 1, insert: m[1] === ' ' ? 'x' : ' ' }, userEvent: 'input.task' })
}

class Picture extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly host: LiveHost) { super() }
  eq(o: Picture) { return o.src === this.src && o.alt === this.alt }
  toDOM(view: EditorView) {
    const box = document.createElement('span')
    box.className = 'cm-image'
    const img = document.createElement('img')
    img.alt = this.alt
    img.onload = () => view.requestMeasure()
    box.append(img)
    loadImage(img, this.host.path(), this.src, this.host.remoteImages())
    return box
  }
  ignoreEvent() { return false }
}

class Formula extends WidgetType {
  constructor(readonly source: string, readonly display: boolean) { super() }
  eq(o: Formula) { return o.source === this.source && o.display === this.display }
  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? 'div' : 'span')
    el.className = this.display ? 'cm-block math' : 'math'
    void math(el, this.source, this.display).then(() => view.requestMeasure())
    return el
  }
  ignoreEvent() { return false }
}

class Rule extends WidgetType {
  eq() { return true }
  toDOM() {
    const s = document.createElement('span')
    s.className = 'cm-rule'
    return s
  }
  ignoreEvent() { return false }
}

/** 表格和图表：光标在外面时显示成品，点进去变回源文 */
class Block extends WidgetType {
  constructor(readonly source: string, readonly kind: 'table' | 'diagram', readonly host: LiveHost) { super() }
  eq(o: Block) { return o.source === this.source && o.kind === this.kind }
  toDOM(view: EditorView) {
    const el = document.createElement('div')
    el.className = `cm-block prose ${this.kind}-block`
    if (this.kind === 'table') {
      el.append(render(this.source))
      el.querySelectorAll('img').forEach((img) =>
        loadImage(img, this.host.path(), img.dataset.src ?? '', this.host.remoteImages()),
      )
      el.querySelectorAll<HTMLElement>('.math').forEach((m) => void math(m, m.textContent ?? '', false))
    } else {
      const d = document.createElement('div')
      d.className = 'diagram'
      el.append(d)
      void diagram(d, this.source).then(() => view.requestMeasure())
    }
    el.onmousedown = (e) => {
      if ((e.target as HTMLElement).closest('a')) return
      e.preventDefault()
      const start = view.posAtDOM(el)
      // 点到第几行就把光标放到源文的那一行
      const row = (e.target as HTMLElement).closest('tr')
      const rows = [...el.querySelectorAll('tr')]
      const n = row ? rows.indexOf(row) : 0
      const line = view.state.doc.lineAt(start).number + (n > 0 ? n + 1 : this.kind === 'table' ? 0 : 1)
      const target = view.state.doc.line(Math.min(line, view.state.doc.lines))
      const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>('td,th')?.cellIndex ?? 0
      let at = target.from
      for (let i = 0, seen = target.text.trimStart()[0] === '|' ? -1 : 0; i < target.length; i++) {
        if (seen === cell) { at = target.from + i; break }
        if (target.text[i] === '|' && target.text[i - 1] !== '\\') seen++
        at = target.from + i + 1
      }
      if (this.kind === 'table') while (view.state.sliceDoc(at, at + 1) === ' ') at++
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
      view.focus()
    }
    return el
  }
  ignoreEvent() { return true }
}

/** 文首的元数据收成一行标签，点一下再编辑 */
class Matter extends WidgetType {
  constructor(readonly tags: string[]) { super() }
  eq(o: Matter) { return o.tags.join() === this.tags.join() }
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-block tag-row'
    el.title = '点按编辑文稿属性'
    for (const t of this.tags.length ? this.tags.map((x) => `#${x}`) : ['文稿属性']) {
      const s = document.createElement('span')
      s.textContent = t
      el.append(s)
    }
    return el
  }
  ignoreEvent() { return false }
}

export function matterTags(raw: string) {
  const m = /^tags:[ \t]*(?:\[?([^\]\n]*)\]?|)((?:\n\s*- .+)*)/m.exec(raw)
  if (!m) return []
  const list = m[2] ? m[2].split('\n').map((s) => s.replace(/^\s*- /, '')) : m[1]!.split(/[,，]/)
  return list.map((s) => s.trim().replace(/^["'#]+|["']+$/g, '')).filter(Boolean)
}

const touches = (state: EditorState, from: number, to: number) =>
  state.selection.ranges.some((r) => r.from <= to && r.to >= from)

function matterEnd(state: EditorState) {
  if (state.doc.line(1).text !== '---') return 0
  return frontMatter(state.sliceDoc(0, Math.min(state.doc.length, 5000)))?.length ?? 0
}

/** 跨行的块级替换必须来自 StateField */
function blocks(state: EditorState, host: LiveHost): DecorationSet {
  const out: Range<Decoration>[] = []
  const skip = matterEnd(state)
  const add = (from: number, to: number, widget: WidgetType) => {
    if (from >= skip && !touches(state, from, to)) out.push(Decoration.replace({ widget, block: true }).range(from, to))
  }
  const walk = (node: SyntaxNode) => {
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (n.name === 'Table') {
        const from = state.doc.lineAt(n.from).from
        add(from, state.doc.lineAt(n.to).to, new Block(state.sliceDoc(from, n.to), 'table', host))
      } else if (n.name === 'FencedCode') {
        const info = n.getChild('CodeInfo')
        if (info && state.sliceDoc(info.from, info.to).trim().toLowerCase() === 'mermaid') {
          const code = n.getChild('CodeText')
          if (code) add(n.from, n.to, new Block(state.sliceDoc(code.from, code.to), 'diagram', host))
        }
      } else if (n.name === 'Paragraph') {
        const s = state.sliceDoc(n.from, Math.min(n.to, n.from + 4000))
        if (s.startsWith('$$') && s.trimEnd().endsWith('$$') && s.length > 4)
          add(n.from, n.to, new Formula(s.trim().slice(2, -2), true))
      }
    }
  }
  if (skip) {
    const end = skip - (state.sliceDoc(skip - 1, skip) === '\n' ? 1 : 0)
    if (!touches(state, 1, end)) {
      const widget = new Matter(matterTags(state.sliceDoc(4, end)))
      out.push(Decoration.replace({ widget, block: true }).range(0, end))
    }
  }
  walk(syntaxTree(state).topNode)
  return Decoration.set(out, true)
}

const line = (cls: string) => Decoration.line({ class: cls })
const mark = (cls: string) => Decoration.mark({ class: cls })
const LINES = {
  h: [1, 2, 3, 4, 5, 6].map((n) => line(`cm-h cm-h${n}`)),
  quote: line('cm-quote'), code: line('cm-code'), first: line('cm-code-first'), last: line('cm-code-last'),
  matter: line('cm-matter'), done: line('cm-done'), item: line('cm-item'), blank: line('cm-blank'),
}
const MARKS = { tag: mark('cm-tag'), code: mark('cm-inline-code'), link: mark('cm-link'), fence: mark('cm-fence'), dim: mark('cm-mark') }

function inline(view: EditorView, host: LiveHost): DecorationSet {
  const { state } = view
  const out: Range<Decoration>[] = []
  const focus = view.hasFocus
  const near = (from: number, to: number) => focus && touches(state, from, to)
  const skip = matterEnd(state)
  const seen = new Set<string>()
  const addLine = (pos: number, d: Decoration, key: string) => {
    const from = state.doc.lineAt(pos).from
    if (!seen.has(key + from)) {
      seen.add(key + from)
      out.push(d.range(from))
    }
  }
  const conceal = (from: number, to: number, show: boolean) => {
    if (to > from) out.push((show ? MARKS.dim : hide).range(from, to))
  }
  const codes: [number, number][] = []

  if (skip) for (let n = 1, l = state.doc.line(1); l.from < skip; l = state.doc.line(++n)) {
    out.push(LINES.matter.range(l.from))
    if (n >= state.doc.lines) break
  }

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: (n) => {
        if (n.to <= skip && n.name !== 'Document') return false
        const l = () => state.doc.lineAt(n.from)
        const parent = n.node.parent
        switch (n.name) {
          case 'ATXHeading1': case 'ATXHeading2': case 'ATXHeading3':
          case 'ATXHeading4': case 'ATXHeading5': case 'ATXHeading6':
            addLine(n.from, LINES.h[Number(n.name.at(-1)) - 1]!, 'h')
            break
          case 'SetextHeading1': case 'SetextHeading2':
            addLine(n.from, LINES.h[Number(n.name.at(-1)) - 1]!, 'h')
            break
          case 'HeaderMark': {
            const show = near(l().from, l().to)
            // 连同后面的空格一起隐藏
            const space = n.from === (parent?.from ?? -1) && state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0
            conceal(n.from, n.to + space, show)
            break
          }
          case 'EmphasisMark': case 'StrikethroughMark':
            if (parent) conceal(n.from, n.to, near(parent.from, parent.to))
            break
          case 'InlineCode': {
            codes.push([n.from, n.to])
            out.push(MARKS.code.range(n.from, n.to))
            const marks = n.node.getChildren('CodeMark')
            for (const m of marks) conceal(m.from, m.to, near(n.from, n.to))
            return false
          }
          case 'Link': {
            const marks = n.node.getChildren('LinkMark')
            const url = n.node.getChild('URL')
            if (marks.length < 2 || !url) break
            out.push(MARKS.link.range(marks[0]!.to, marks[1]!.from || marks[0]!.to))
            const show = near(n.from, n.to)
            conceal(marks[0]!.from, marks[0]!.to, show)
            conceal(marks[1]!.from, n.to, show)
            break
          }
          case 'URL': case 'Autolink':
            if (parent?.name === 'Paragraph') out.push(MARKS.link.range(n.from, n.to))
            break
          case 'Image': {
            const url = n.node.getChild('URL')
            if (!url) break
            const src = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, '')
            const marks = n.node.getChildren('LinkMark')
            const alt = marks[1] ? state.sliceDoc(marks[0]!.to, marks[1].from) : ''
            const widget = new Picture(src, alt, host)
            if (near(n.from, n.to)) out.push(Decoration.widget({ widget, side: 1 }).range(n.to), MARKS.dim.range(n.from, n.to))
            else out.push(Decoration.replace({ widget }).range(n.from, n.to))
            return false
          }
          case 'QuoteMark': {
            const space = state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0
            conceal(n.from, n.to + space, near(l().from, l().to))
            break
          }
          case 'Blockquote':
            for (let p = Math.max(n.from, from); p <= Math.min(n.to, to); p = state.doc.lineAt(p).to + 1) addLine(p, LINES.quote, 'q')
            break
          case 'ListMark': {
            const item = parent
            const task = item?.getChild('Task')
            if (task) {
              conceal(n.from, task.from, false)
              if (/[xX]/.test(state.sliceDoc(task.from + 1, task.from + 2))) addLine(n.from, LINES.done, 'd')
            } else if (item?.parent?.name === 'BulletList') {
              out.push(Decoration.replace({ widget: new Bullet() }).range(n.from, n.to))
            } else out.push(mark('cm-number').range(n.from, n.to))
            addLine(n.from, LINES.item, 'i')
            break
          }
          case 'TaskMarker':
            out.push(Decoration.replace({ widget: new Check(/[xX]/.test(state.sliceDoc(n.from, n.to))) }).range(n.from, n.to))
            break
          case 'HorizontalRule':
            if (!near(n.from, n.to)) out.push(Decoration.replace({ widget: new Rule() }).range(n.from, n.to))
            break
          case 'FencedCode': case 'CodeBlock': {
            codes.push([n.from, n.to])
            const first = state.doc.lineAt(n.from).from
            const last = state.doc.lineAt(n.to).from
            for (let p = Math.max(first, state.doc.lineAt(from).from); p <= Math.min(last, to); p = state.doc.lineAt(p).to + 1) {
              addLine(p, LINES.code, 'c')
              if (p === first) addLine(p, LINES.first, 'cf')
              if (p === last) addLine(p, LINES.last, 'cl')
              if (p >= last) break
            }
            break
          }
          case 'CodeMark': case 'CodeInfo':
            out.push(MARKS.fence.range(n.from, n.to))
            break
          case 'Escape':
            conceal(n.from, n.from + 1, near(n.from, n.to))
            break
        }
        return undefined
      },
    })
    // 语法树不认识公式和标签，在可见文本里单独找
    const text = state.sliceDoc(from, to)
    const inCode = (a: number, b: number) => codes.some(([x, y]) => a < y && b > x)
    for (let p = state.doc.lineAt(from); ; p = state.doc.line(p.number + 1)) {
      if (!p.length && !inCode(p.from, p.from + 1)) addLine(p.from, LINES.blank, 'b')
      if (p.to >= to || p.number >= state.doc.lines) break
    }
    for (const m of text.matchAll(/(?<=^|\s)#(?=[\p{L}\p{N}_/-]*[\p{L}_])[\p{L}\p{N}_/-]+/gmu)) {
      const a = from + m.index
      if (a >= skip && !inCode(a, a + m[0].length)) out.push(MARKS.tag.range(a, a + m[0].length))
    }
    for (const m of text.matchAll(/(?<![\\$])\$((?:[^\s$\\]|\\.)(?:(?:[^$\\\n]|\\.)*(?:[^\s$\\]|\\.))?)\$(?![\d$])/g)) {
      const a = from + m.index
      const b = a + m[0].length
      if (a < skip || inCode(a, b) || near(a, b)) continue
      out.push(Decoration.replace({ widget: new Formula(m[1]!, false) }).range(a, b))
    }
  }
  return Decoration.set(out, true)
}

export function live(host: LiveHost) {
  const field = StateField.define<DecorationSet>({
    create: (s) => blocks(s, host),
    update(value, tr) {
      // 输入法组字期间不重建，避免打断候选窗
      if (tr.docChanged && tr.isUserEvent('input.type.compose')) return value.map(tr.changes)
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(refresh)) || syntaxTree(tr.startState) !== syntaxTree(tr.state))
        return blocks(tr.state, host)
      return value
    },
    provide: (f) => EditorView.decorations.from(f),
  })
  const plugin = ViewPlugin.fromClass(
    class {
      deco: DecorationSet
      constructor(view: EditorView) { this.deco = inline(view, host) }
      update(u: ViewUpdate) {
        if (u.view.composing && u.docChanged) this.deco = this.deco.map(u.changes)
        else if (
          u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged ||
          u.transactions.some((t) => t.effects.some((e) => e.is(refresh))) ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        ) this.deco = inline(u.view, host)
      }
    },
    {
      decorations: (v) => v.deco,
      eventHandlers: {
        compositionend(_e, view) {
          setTimeout(() => view.dispatch({ effects: refresh.of(null) }))
        },
      },
    },
  )
  const links = EditorView.domEventHandlers({
    mousedown(e, view) {
      const el = (e.target as HTMLElement).closest('.cm-link')
      // 普通单击留给放置光标，按住 Ctrl 才跳转
      if (!el || e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false
      const href = linkAt(view, view.posAtDOM(el))
      if (!href) return false
      e.preventDefault()
      host.openLink(href)
      return true
    },
  })
  return [field, plugin, links]
}

export function linkAt(view: EditorView, pos: number): string | null {
  for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === 'URL' || n.name === 'Autolink') return view.state.sliceDoc(n.from, n.to).replace(/^<|>$/g, '')
    if (n.name === 'Link') {
      const u = n.getChild('URL')
      return u ? view.state.sliceDoc(u.from, u.to).replace(/^<|>$/g, '') : null
    }
  }
  return null
}
