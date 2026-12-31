import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'
import footnote from 'markdown-it-footnote'
import { esc } from './util'

export interface Heading { level: number; text: string; line: number }

export function frontMatter(text: string) {
  const m = /^---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$)/.exec(text)
  return m ? { raw: m[1]!, length: m[0].length, lines: m[0].split('\n').length - 1 } : null
}

const md = new MarkdownIt({ html: true, linkify: true, typographer: false })
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
md.use(footnote)

// 每个块记下源文行号，用于分栏跟随、大纲跳转和勾选任务
md.core.ruler.push('lines', (state) => {
  const offset = (state.env as { offset?: number }).offset ?? 0
  for (const t of state.tokens) {
    if (t.map && t.nesting !== -1 && t.type !== 'inline') t.attrSet('data-line', String(t.map[0] + 1 + offset))
  }
})

// - [ ] 任务
md.core.ruler.after('inline', 'tasks', (state) => {
  state.tokens.forEach((t, i) => {
    if (t.type !== 'inline' || state.tokens[i - 2]?.type !== 'list_item_open') return
    const first = t.children?.[0]
    const m = first?.type === 'text' ? /^\[([ xX])\]\s/.exec(first.content) : null
    if (!first || !m) return
    first.content = first.content.slice(m[0].length)
    const done = m[1] !== ' '
    state.tokens[i - 2]!.attrJoin('class', done ? 'task done' : 'task')
    const box = new state.Token('html_inline', '', 0)
    box.content = `<input type="checkbox" class="check"${done ? ' checked' : ''}>`
    t.children!.unshift(box)
  })
})

const ALERTS: Record<string, string> = { note: '备注', tip: '提示', important: '重要', warning: '注意', caution: '警告' }
md.core.ruler.after('inline', 'alerts', (state) => {
  state.tokens.forEach((t, i) => {
    const inline = state.tokens[i + 2]
    if (t.type !== 'blockquote_open' || inline?.type !== 'inline') return
    const m = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i.exec(inline.content)
    if (!m || !inline.children) return
    const kind = m[1]!.toLowerCase()
    t.attrJoin('class', `alert ${kind}`)
    t.attrSet('data-label', ALERTS[kind]!)
    const br = inline.children.findIndex((c) => c.type === 'softbreak' || c.type === 'hardbreak')
    inline.children.splice(0, br < 0 ? inline.children.length : br + 1)
  })
})

// $行内$ 与 $$块级$$ 公式。美元金额不会被误认：内侧不能有空格，右侧不能紧跟数字
md.inline.ruler.before('escape', 'math', (state, silent) => {
  if (state.src[state.pos] !== '$') return false
  const m = /^\$\$([^$]+?)\$\$|^\$((?:[^\s$\\]|\\.)(?:(?:[^$\\\n]|\\.)*(?:[^\s$\\]|\\.))?)\$(?!\d)/.exec(state.src.slice(state.pos))
  if (!m) return false
  if (!silent) {
    const t = state.push('math', 'span', 0)
    t.content = (m[1] ?? m[2])!.trim()
    t.meta = { display: !!m[1] }
  }
  state.pos += m[0].length
  return true
})
// #标签
md.inline.ruler.before('emphasis', 'hashtag', (state, silent) => {
  const { src, pos } = state
  if (src[pos] !== '#' || (pos > 0 && !/\s/.test(src[pos - 1]!))) return false
  const m = /^#(?=[\p{L}\p{N}_/-]*[\p{L}_])[\p{L}\p{N}_/-]+/u.exec(src.slice(pos))
  if (!m) return false
  if (!silent) state.push('hashtag', 'span', 0).content = m[0]
  state.pos += m[0].length
  return true
})
md.renderer.rules.hashtag = (tokens, i) => `<span class="hashtag">${esc(tokens[i]!.content)}</span>`

md.block.ruler.before(
  'fence',
  'math_block',
  (state, start, end, silent) => {
    const at = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]!)
    if (!at(start).startsWith('$$')) return false
    const one = /^\$\$(.+)\$\$\s*$/.exec(at(start))
    let next = start
    if (!one) {
      do next++
      while (next < end && !at(next).trimEnd().endsWith('$$'))
      if (next >= end) return false
    }
    if (silent) return true
    const t = state.push('math_block', 'div', 0)
    t.content = one ? one[1]! : [at(start).slice(2), ...range(start + 1, next).map(at), at(next).trimEnd().slice(0, -2)].join('\n')
    t.map = [start, next + 1]
    state.line = next + 1
    return true
  },
  { alt: ['paragraph', 'blockquote', 'list'] },
)
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)

md.renderer.rules.math = (tokens, i) =>
  `<span class="math"${tokens[i]!.meta?.display ? ' data-display="1"' : ''}>${esc(tokens[i]!.content)}</span>`
md.renderer.rules.math_block = (tokens, i, _o, _e, r) =>
  `<div class="math" data-display="1"${r.renderAttrs(tokens[i]!)}>${esc(tokens[i]!.content.trim())}</div>`
md.renderer.rules.fence = (tokens, i, _o, _e, r) => {
  const t = tokens[i]!
  const lang = t.info.trim().split(/\s+/)[0] ?? ''
  if (lang.toLowerCase() === 'mermaid') return `<div class="diagram"${r.renderAttrs(t)}>${esc(t.content)}</div>`
  return `<pre${r.renderAttrs(t)} data-lang="${esc(lang)}"><code>${esc(t.content)}</code></pre>`
}
md.renderer.rules.table_open = (tokens, i, _o, _e, r) => `<div class="table"${r.renderAttrs(tokens[i]!)}><table>`
md.renderer.rules.table_close = () => '</table></div>'

export const isRemote = (src: string) => /^(https?:)?\/\//i.test(src)

/** 外部 Markdown 一律按不可信内容处理，脚本、样式和表单都会被清除 */
function clean(html: string): DocumentFragment {
  const box = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'audio', 'video'],
    FORBID_ATTR: ['style', 'srcset'],
    ALLOW_UNKNOWN_PROTOCOLS: false,
  }) as DocumentFragment
  for (const el of box.querySelectorAll('input')) if (el.type !== 'checkbox') el.remove()
  // 图片由应用读取后再填入，渲染阶段不发起任何请求
  for (const img of box.querySelectorAll('img')) {
    img.dataset.src = img.getAttribute('src') ?? ''
    img.removeAttribute('src')
  }
  return box
}

export function render(text: string): DocumentFragment {
  const fm = frontMatter(text)
  return clean(md.render(fm ? text.slice(fm.length) : text, { offset: fm?.lines ?? 0 }))
}

export const inline = (text: string) => clean(md.renderInline(text))

export function outline(text: string): Heading[] {
  const list: Heading[] = []
  const lines = text.split('\n')
  const fm = frontMatter(text)
  let fence = ''
  for (let i = fm?.lines ?? 0; i < lines.length; i++) {
    const line = lines[i]!
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (f) {
      if (!fence) fence = f
      else if (f[0] === fence[0] && f.length >= fence.length) fence = ''
      continue
    }
    if (fence) continue
    const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) list.push({ level: m[1]!.length, text: plain(m[2]!), line: i + 1 })
  }
  return list
}

export const plain = (s: string) =>
  s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|~~|`)(.+?)\1/g, '$2').replace(/[*_](\S.*?)[*_]/g, '$1')
