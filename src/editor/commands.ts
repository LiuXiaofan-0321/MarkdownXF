import { EditorSelection, type ChangeSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

/** 加粗、斜体等成对标记。再按一次取消。 */
export function wrap(view: EditorView, mark: string, close = mark) {
  const { state } = view
  view.dispatch(
    state.changeByRange((r) => {
      const { from, to } = r.empty ? (state.wordAt(r.head) ?? r) : r
      const n = mark.length
      const c = close.length
      const text = state.sliceDoc(from, to)
      const single = mark === '*' // 避免把 ** 当成 *
      const outside =
        state.sliceDoc(from - n, from) === mark && state.sliceDoc(to, to + c) === close &&
        !(single && state.sliceDoc(from - 2, from) === '**' && state.sliceDoc(from - 3, from) !== '***')
      if (outside)
        return {
          changes: [{ from: from - n, to: from }, { from: to, to: to + c }],
          range: EditorSelection.range(from - n, to - n),
        }
      if (text.length >= n + c && text.startsWith(mark) && text.endsWith(close) && !(single && text.startsWith('**')))
        return {
          changes: { from, to, insert: text.slice(n, -c) },
          range: EditorSelection.range(from, to - n - c),
        }
      return {
        changes: [{ from, insert: mark }, { from: to, insert: close }],
        range: r.empty && from === to ? EditorSelection.cursor(from + n) : EditorSelection.range(from + n, to + n),
      }
    }),
    { userEvent: 'input.format', scrollIntoView: true },
  )
  view.focus()
  return true
}

const PREFIX = /^(\s*)(?:(#{1,6})\s+|(>)\s?|([-+*])\s+(\[[ xX]\]\s+)?|(\d+)[.)]\s+)?/
export type LineKind = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'quote' | 'bullet' | 'task' | 'number'

function kindOf(text: string): LineKind {
  const m = PREFIX.exec(text)!
  if (m[2]) return `h${m[2].length}` as LineKind
  if (m[3]) return 'quote'
  if (m[4]) return m[5] ? 'task' : 'bullet'
  return m[6] ? 'number' : 'p'
}

/** 设置所选行的类型。已经是该类型时恢复成正文。 */
export function setLines(view: EditorView, kind: LineKind) {
  const { state } = view
  const changes: ChangeSpec[] = []
  const lines = new Set<number>()
  for (const r of state.selection.ranges)
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) lines.add(n)
  const list = [...lines].map((n) => state.doc.line(n)).filter((l) => lines.size === 1 || l.text.trim())
  const target = list.every((l) => kindOf(l.text) === kind) ? 'p' : kind
  list.forEach((l, i) => {
    const m = PREFIX.exec(l.text)!
    const prefix = {
      p: '', quote: '> ', bullet: '- ', task: '- [ ] ', number: `${i + 1}. `,
      h1: '# ', h2: '## ', h3: '### ', h4: '#### ', h5: '##### ', h6: '###### ',
    }[target]
    changes.push({ from: l.from + m[1]!.length, to: l.from + m[0].length, insert: prefix })
  })
  const set = state.changes(changes)
  view.dispatch({ changes: set, selection: state.selection.map(set, 1), userEvent: 'input.format', scrollIntoView: true })
  view.focus()
  return true
}

export function link(view: EditorView) {
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to)
  const url = /^https?:\/\/\S+$/.test(text)
  const insert = url ? `[](${text})` : `[${text}](https://)`
  const anchor = url ? from + 1 : from + text.length + 3
  view.dispatch({
    changes: { from, to, insert },
    selection: url ? { anchor } : { anchor, head: anchor + 8 },
    userEvent: 'input.format',
  })
  view.focus()
  return true
}

/** 插入独立成段的内容，`¦` 是光标位置，成对出现时选中其间文字 */
export function insertBlock(view: EditorView, template: string, from?: number, to?: number) {
  const { state } = view
  const l = state.doc.lineAt(from ?? state.selection.main.head)
  const a = from ?? (l.text.trim() ? l.to : l.from)
  const b = to ?? (l.text.trim() ? l.to : l.to)
  const before = state.sliceDoc(l.from, a).trim() ? '\n\n' : a > 0 && l.number > 1 && state.doc.line(l.number - 1).text.trim() ? '\n' : ''
  const next = b < state.doc.length ? state.doc.lineAt(Math.min(b + 1, state.doc.length)).text.trim() : ''
  const text = before + template + (next ? '\n' : '')
  const at = text.indexOf('¦')
  const end = text.indexOf('¦', at + 1) - 1
  const insert = text.replaceAll('¦', '')
  view.dispatch({
    changes: { from: a, to: b, insert },
    selection: { anchor: a + (at < 0 ? insert.length : at), head: a + (at < 0 ? insert.length : Math.max(at, end)) },
    scrollIntoView: true,
    userEvent: 'input.format',
  })
  view.focus()
  return true
}

export const TABLE = '| ¦列 1¦ | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n'

/** 表格里 Tab 跳到下一格，末尾再按新增一行 */
export function nextCell(view: EditorView, back = false): boolean {
  const { state } = view
  const head = state.selection.main.head
  const l = state.doc.lineAt(head)
  if (!/^\s*\|.*\|\s*$/.test(l.text)) return false
  const select = (n: number, index: number): boolean => {
    const row = state.doc.line(n)
    const bars = [...row.text.matchAll(/(?<!\\)\|/g)].map((m) => m.index)
    const i = index < 0 ? bars.length - 2 : index
    if (i >= bars.length - 1) return false
    const cell = row.text.slice(bars[i]! + 1, bars[i + 1]!)
    const pad = cell.trim() ? cell.length - cell.trimStart().length : Math.min(1, cell.length)
    const from = row.from + bars[i]! + 1 + pad
    view.dispatch({ selection: { anchor: from, head: from + cell.trim().length }, scrollIntoView: true })
    return true
  }
  const index = [...l.text.slice(0, head - l.from).matchAll(/(?<!\\)\|/g)].length - 1
  if (back ? index > 0 : select(l.number, index + 1)) return back ? select(l.number, index - 1) : true
  const isRow = (n: number) => n >= 1 && n <= state.doc.lines && /^\s*\|/.test(state.doc.line(n).text)
  let n = l.number + (back ? -1 : 1)
  if (isRow(n) && /^[\s|:-]+$/.test(state.doc.line(n).text) && state.doc.line(n).text.includes('-')) n += back ? -1 : 1
  if (isRow(n)) return select(n, back ? -1 : 0)
  if (back) return true
  const columns = [...l.text.matchAll(/(?<!\\)\|/g)].length - 1
  view.dispatch({
    changes: { from: l.to, insert: `\n|${'  |'.repeat(columns)}` },
    selection: { anchor: l.to + 3 },
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}
