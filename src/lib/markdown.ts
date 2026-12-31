import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'
import abbr from 'markdown-it-abbr'
import deflist from 'markdown-it-deflist'
import { full as emoji } from 'markdown-it-emoji'
import footnote from 'markdown-it-footnote'
import ins from 'markdown-it-ins'
import highlighted from 'markdown-it-mark'
import subscript from 'markdown-it-sub'
import superscript from 'markdown-it-sup'
import { esc } from './util'

export interface Heading { level: number; text: string; line: number }

export function frontMatter(text: string) {
  const m = /^---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$)/.exec(text)
  return m ? { raw: m[1]!, length: m[0].length, lines: m[0].split('\n').length - 1 } : null
}

const md = new MarkdownIt({ html: true, linkify: true, typographer: false })
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
md.use(footnote).use(subscript).use(superscript).use(highlighted).use(ins).use(deflist).use(abbr)
// 只认 :smile: 这种完整写法，不把 :) 和 8-) 之类换成表情
md.use(emoji, { shortcuts: {} })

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
/** Obsidian、VuePress 等工具的提示框写法归到同样五种颜色 */
const ALIAS: Record<string, [string, string]> = {
  info: ['note', '信息'], abstract: ['note', '摘要'], summary: ['note', '摘要'], tldr: ['note', '摘要'], todo: ['note', '待办'], quote: ['note', '引用'], cite: ['note', '引用'],
  hint: ['tip', '提示'], success: ['tip', '完成'], check: ['tip', '完成'], done: ['tip', '完成'],
  example: ['important', '示例'], question: ['warning', '问题'], help: ['warning', '问题'], faq: ['warning', '问题'], attention: ['warning', '注意'],
  danger: ['caution', '危险'], error: ['caution', '错误'], failure: ['caution', '失败'], fail: ['caution', '失败'], bug: ['caution', '缺陷'],
}
const alertOf = (name: string, title: string): [string, string] | null => {
  const kind = name.toLowerCase()
  const [tone, label] = ALIAS[kind] ?? (ALERTS[kind] ? [kind, ALERTS[kind]] : ['', ''])
  return tone ? [tone, title.trim() || label] : null
}
md.core.ruler.after('inline', 'alerts', (state) => {
  state.tokens.forEach((t, i) => {
    const inline = state.tokens[i + 2]
    if (t.type !== 'blockquote_open' || inline?.type !== 'inline') return
    const m = /^\[!([a-z]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/i.exec(inline.content)
    const as = m && alertOf(m[1]!, m[2]!)
    if (!as || !inline.children) return
    t.attrJoin('class', `alert ${as[0]}`)
    t.attrSet('data-label', as[1])
    const br = inline.children.findIndex((c) => c.type === 'softbreak' || c.type === 'hardbreak')
    inline.children.splice(0, br < 0 ? inline.children.length : br + 1)
  })
})

// ::: tip 标题 … :::
md.block.ruler.before(
  'fence',
  'container',
  (state, start, end, silent) => {
    const at = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]!)
    const m = /^(:{3,})\s*([a-z]+)\s*(.*)$/i.exec(at(start))
    const fold = m?.[2]!.toLowerCase() === 'details'
    const as = m && (fold ? (['details', m[3]!.trim() || '详情'] as [string, string]) : alertOf(m[2]!, m[3]!))
    if (!m || !as) return false
    let next = start + 1
    for (let depth = 1; next < end; next++) {
      if (/^:{3,}\s*$/.test(at(next))) { if (!--depth) break }
      else if (/^:{3,}\s*[a-z]/i.test(at(next))) depth++
    }
    if (silent) return true
    const parent = state.parentType
    const max = state.lineMax
    state.lineMax = next
    const open = state.push('container_open', fold ? 'details' : 'blockquote', 1)
    open.map = [start, next]
    open.block = true
    if (fold) {
      state.push('summary_open', 'summary', 1)
      const t = state.push('inline', '', 0)
      t.content = as[1]
      t.map = [start, start + 1]
      t.children = []
      state.push('summary_close', 'summary', -1)
    } else {
      open.attrSet('class', `alert ${as[0]}`)
      open.attrSet('data-label', as[1])
    }
    state.md.block.tokenize(state, start + 1, next)
    state.push('container_close', fold ? 'details' : 'blockquote', -1).block = true
    state.parentType = parent
    state.lineMax = max
    state.line = Math.min(next + 1, end)
    return true
  },
  { alt: ['paragraph', 'blockquote', 'list'] },
)

// [TOC] 目录，与 \newpage 分页
md.block.ruler.before('paragraph', 'marker', (state, start, _end, silent) => {
  const text = state.src.slice(state.bMarks[start]! + state.tShift[start]!, state.eMarks[start]!).trim()
  const toc = /^(\[toc\]|\[\[_?toc_?\]\])$/i.test(text)
  if (!toc && !/^\\(newpage|pagebreak)$/.test(text)) return false
  if (silent) return true
  const t = state.push(toc ? 'toc' : 'page_break', 'div', 0)
  t.map = [start, start + 1]
  state.line = start + 1
  return true
})
md.renderer.rules.toc = (tokens, i, _o, _e, r) => `<nav class="toc"${r.renderAttrs(tokens[i]!)}></nav>`
md.renderer.rules.page_break = (tokens, i, _o, _e, r) => `<div class="page-break"${r.renderAttrs(tokens[i]!)}></div>`

// [[双链]] 与 ![[图片]]
md.inline.ruler.before('link', 'wiki', (state, silent) => {
  const m = /^(!?)\[\[([^\[\]|#\n]+)(#[^\[\]|\n]*)?(?:\|([^\[\]\n]*))?\]\]/.exec(state.src.slice(state.pos))
  if (!m) return false
  const [all, embed, name, anchor = '', alias] = m
  const image = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(name!.trim())
  if (embed && !image) return false
  if (!silent) {
    const target = encodeURI(name!.trim())
    if (embed) {
      const t = state.push('image', 'img', 0)
      t.attrs = [['src', target], ['alt', '']]
      t.children = []
      t.content = ''
      if (/^\d+$/.test(alias ?? '')) t.attrs.push(['width', alias!])
    } else {
      state.push('link_open', 'a', 1).attrs = [['href', (/\.[a-z]{1,8}$/i.test(name!) ? target : `${target}.md`) + anchor]]
      state.push('text', '', 0).content = alias || name!.trim() + anchor.replace('#', ' › ')
      state.push('link_close', 'a', -1)
    }
  }
  state.pos += all.length
  return true
})

// $行内$ 与 $$块级$$ 公式。美元金额不会被误认：内侧不能有空格，右侧不能紧跟数字
md.inline.ruler.before('escape', 'math', (state, silent) => {
  if (state.src[state.pos] === '\\') {
    // LaTeX 写法 \( \) 与 \[ \]
    const l = /^\\\(([\s\S]+?)\\\)|^\\\[([\s\S]+?)\\\]/.exec(state.src.slice(state.pos))
    if (!l) return false
    if (!silent) {
      const t = state.push('math', 'span', 0)
      t.content = (l[1] ?? l[2])!.trim()
      t.meta = { display: !!l[2] }
    }
    state.pos += l[0].length
    return true
  }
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
  if (/^(math|latex-math|katex)$/i.test(lang)) return `<div class="math" data-display="1"${r.renderAttrs(t)}>${esc(t.content.trim())}</div>`
  if (lang.toLowerCase() === 'mermaid') return `<div class="diagram"${r.renderAttrs(t)}>${esc(t.content)}</div>`
  return `<pre${r.renderAttrs(t)} data-lang="${esc(lang)}"><code>${esc(t.content)}</code></pre>`
}
md.renderer.rules.table_open = (tokens, i, _o, _e, r) => `<div class="table"${r.renderAttrs(tokens[i]!)}><table>`
md.renderer.rules.table_close = () => '</table></div>'

export const isRemote = (src: string) => /^(https?:)?\/\//i.test(src)

/** 行内样式只放行排版相关的几种，且不能引用外部资源或脱离文档流 */
const STYLE = /^(color|background|background-color|text-align|text-indent|text-decoration|font-size|font-weight|font-style|font-family|line-height|letter-spacing|vertical-align|white-space|width|height|max-width|max-height|min-width|float|clear|opacity|columns|column-count|column-gap|display|gap|flex|flex-wrap|align-items|justify-content|grid-template-columns|(margin|padding|border)(-(top|right|bottom|left|radius|color|style|width))?|(page-)?break-(before|after|inside))$/
export const safeStyle = (css: string) =>
  css
    .split(';')
    .map((d) => d.split(/:(.*)/s).map((x) => x.trim()))
    .filter(([k, v]) => k && v && STYLE.test(k.toLowerCase()) && !/url|expression|image|var\(|attr\(|[\\<>@{}]|(^|\s)-\d/i.test(v))
    .map(([k, v]) => `${k}:${v}`)
    .join(';')
if (DOMPurify.isSupported) DOMPurify.addHook('uponSanitizeAttribute', (_el, data) => {
  if (data.attrName !== 'style') return
  data.attrValue = safeStyle(data.attrValue)
  data.keepAttr = !!data.attrValue
})

/** 播放器在文稿里不能直接用，换成可以点开的链接 */
function media(html: string) {
  if (!/<(video|audio|iframe|embed)\b/i.test(html)) return html
  const t = document.createElement('template')
  t.innerHTML = html
  t.content.querySelectorAll('video, audio, iframe, embed').forEach((el) => {
    const src = el.getAttribute('src') ?? el.querySelector('source')?.getAttribute('src')
    const a = document.createElement('a')
    a.className = 'media'
    a.href = src ?? ''
    a.textContent = `▶ ${el.localName === 'audio' ? '音频' : el.localName === 'video' ? '视频' : '嵌入内容'}${src ? `：${decodeSafe(src.split(/[?#]/)[0]!.split('/').filter(Boolean).pop() ?? src)}` : ''}`
    el.replaceWith(src ? a : '')
  })
  return t.innerHTML
}
const decodeSafe = (s: string) => {
  try { return decodeURIComponent(s) } catch { return s }
}

/** 外部 Markdown 一律按不可信内容处理，脚本、样式表和表单都会被清除 */
function clean(source: string): DocumentFragment {
  const html = media(source)
  const box = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'audio', 'video'],
    FORBID_ATTR: ['srcset'],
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
  // <!-- pagebreak --> 注释会被清除，先换成分页标记
  const body = (fm ? text.slice(fm.length) : text).replace(/^[ \t]*<!--\s*(?:page-?break|newpage)\s*-->[ \t]*$/gim, '\\newpage')
  const box = clean(md.render(body, { offset: fm?.lines ?? 0 }))
  const nav = box.querySelectorAll<HTMLElement>('nav.toc')
  if (nav.length) nav.forEach((n) => fillToc(n, box))
  return box
}

/** 与 GitHub 相同的标题锚点规则 */
export const slug = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

export function fillToc(nav: HTMLElement, root: ParentNode, max = 3) {
  const used = new Map<string, number>()
  const list = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].map((h) => {
    const s = slug(h.textContent ?? '')
    const n = used.get(s) ?? 0
    used.set(s, n + 1)
    return { level: Number(h.localName[1]), text: h.textContent ?? '', id: n ? `${s}-${n}` : s }
  })
  // 全文只有一个一级标题时它就是标题本身，不列入目录
  const top = list.filter((h) => h.level === 1).length === 1 ? list.filter((h) => h.level > 1) : list
  const min = Math.min(...top.map((h) => h.level))
  nav.replaceChildren(...top.filter((h) => h.level < min + max).map((h) => {
    const a = document.createElement('a')
    a.href = `#${encodeURIComponent(h.id)}`
    a.textContent = h.text
    a.className = `l${h.level - min + 1}`
    return a
  }))
}

/** 给标题编上锚点，导出后目录和文内链接才能跳转 */
export function anchors(root: ParentNode) {
  const used = new Map<string, number>()
  root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6').forEach((h) => {
    const s = slug(h.textContent ?? '')
    const n = used.get(s) ?? 0
    used.set(s, n + 1)
    h.id ||= n ? `${s}-${n}` : s
  })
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
