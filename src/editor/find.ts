import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, SearchQuery, setSearchQuery,
} from '@codemirror/search'
import type { EditorView, Panel, ViewUpdate } from '@codemirror/view'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown>, ...kids: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  Object.assign(e, props)
  e.append(...kids)
  return e
}
const svg = (d: string) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`

/** 文内查找与替换 */
export function findPanel(view: EditorView): Panel {
  const start = getSearchQuery(view.state)
  const find = el('input', { type: 'text', placeholder: '查找', value: start.search })
  find.setAttribute('main-field', 'true')
  const swap = el('input', { type: 'text', placeholder: '替换为', value: start.replace })
  const total = el('span', { className: 'find-count' })
  const button = (html: string, title: string, run: () => void, className = '') => {
    const b = el('button', { innerHTML: html, title, className, onclick: run })
    b.setAttribute('aria-label', title)
    return b
  }
  const commit = () => {
    const query = new SearchQuery({ search: find.value, replace: swap.value, literal: true })
    if (!query.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(query) })
  }
  const count = () => {
    const q = getSearchQuery(view.state)
    if (!q.search) return (total.textContent = '')
    let n = 0
    let at = 0
    const head = view.state.selection.main.from
    for (const m of { [Symbol.iterator]: () => q.getCursor(view.state) as Iterator<{ from: number; to: number }> }) {
      n++
      if (m.from <= head) at = n
      if (n >= 999) break
    }
    return (total.textContent = n ? `${Math.max(at, 1)} / ${n}${n >= 999 ? '+' : ''}` : '无结果')
  }
  find.oninput = () => {
    commit()
    // 边输入边跳到第一个匹配
    const q = getSearchQuery(view.state)
    const from = view.state.selection.main.from
    const next = q.search && (q.getCursor(view.state, from).next().value ?? q.getCursor(view.state).next().value)
    if (next) view.dispatch({ selection: { anchor: next.from, head: next.to }, scrollIntoView: true, userEvent: 'select.search' })
    count()
  }
  swap.oninput = commit
  const row = el('div', { className: 'find-row' },
    el('div', { className: 'find-field' }, find, total),
    button(svg('m6 15 6-6 6 6'), '上一个 Shift+Enter', () => findPrevious(view)),
    button(svg('m6 9 6 6 6-6'), '下一个 Enter', () => findNext(view)),
    el('div', { className: 'find-field' }, swap),
    button('替换', '替换当前', () => replaceNext(view), 'text'),
    button('全部', '全部替换', () => replaceAll(view), 'text'),
    button(svg('M6 6l12 12M18 6 6 18'), '关闭 Esc', () => closeSearchPanel(view)),
  )
  const dom = el('div', { className: 'find' }, row)
  dom.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      closeSearchPanel(view)
      view.focus()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (e.target === swap) replaceNext(view)
      else (e.shiftKey ? findPrevious : findNext)(view)
    }
  }
  return {
    dom,
    top: true,
    mount: () => (find.focus(), find.select(), count()),
    update(u: ViewUpdate) {
      const q = getSearchQuery(u.state)
      if (q.search !== find.value && document.activeElement !== find) find.value = q.search
      if (u.docChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((x) => x.is(setSearchQuery)))) count()
    },
  }
}
