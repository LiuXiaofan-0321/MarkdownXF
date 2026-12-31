import inter from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url'
import katexCss from 'katex/dist/katex.min.css?inline'
import { call, mobile, type Paper } from './api'
import { app, type Doc } from './app.svelte'
import { anchors, fillToc, frontMatter, isRemote, render } from './markdown'
import { diagram, highlight, imagePath, localImage, math } from './rich'
import { MARGINS, PAPERS, themeOf, type ExportOptions, type Theme } from './themes'
import { esc, readBase64 } from './util'

const sheets = import.meta.glob<string>('../export/*.css', { query: '?inline', import: 'default' })
const sheet = (id: string) => sheets[`../export/${id}.css`]!()

/** 渲染成不依赖应用的完整内容：图片内嵌，公式和图表都已画好 */
async function build(doc: Doc, o: { mathml?: boolean; remote?: boolean; theme?: Theme }): Promise<HTMLElement> {
  const root = document.createElement('article')
  root.className = 'prose doc'
  root.append(render(doc.text))
  root.style.cssText = 'position:fixed;left:-9999px;top:0;width:680px'
  document.body.append(root)
  try {
    const jobs: Promise<unknown>[] = []
    root.querySelectorAll<HTMLElement>('.math').forEach((m) => {
      const source = m.textContent ?? ''
      jobs.push(math(m, source, !!m.dataset.display).then(() => {
        const only = m.querySelector('math')
        if (o.mathml && only) m.replaceChildren(only)
      }))
    })
    root.querySelectorAll<HTMLElement>('pre').forEach((p) => {
      const code = p.querySelector('code')
      if (code) jobs.push(highlight(code.textContent ?? '', p.dataset.lang ?? '').then((f) => f && code.replaceChildren(f)))
    })
    root.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
      const src = img.dataset.src ?? ''
      img.removeAttribute('data-src')
      jobs.push(fill(img, src, doc, o.remote !== false).catch(() => {
        const s = document.createElement('span')
        s.className = 'missing'
        s.textContent = `图片：${img.alt || src}`
        img.replaceWith(s)
      }))
    })
    await Promise.all(jobs)
    for (const d of root.querySelectorAll<HTMLElement>('.diagram')) await diagram(d, d.textContent ?? '', o.theme ?? themeOf('apple'))
    root.querySelectorAll('[data-line]').forEach((e) => e.removeAttribute('data-line'))
    root.querySelectorAll('input.check').forEach((e) => e.setAttribute('disabled', ''))
  } finally {
    root.remove()
    root.removeAttribute('style')
  }
  return root
}

async function fill(img: HTMLImageElement, src: string, doc: Doc, remote: boolean) {
  if (src.startsWith('data:')) return void (img.src = src)
  if (isRemote(src)) {
    if (!remote) throw 0
    const url = src.startsWith('//') ? `https:${src}` : src
    // 先确认能打开，打不开的换成文字说明，不留破图
    await new Promise((ok, no) => {
      const probe = new Image()
      probe.onload = ok
      probe.onerror = no
      setTimeout(no, 12_000)
      probe.src = url
    })
    return void (img.src = url)
  }
  if (!doc.path) throw 0
  img.src = await embed(doc.path, src)
  await img.decode().catch(() => {})
}

/** 小图和矢量图原样内嵌，过大的照片缩到够用的尺寸 */
async function embed(doc: string, src: string) {
  const bytes = await call('read_image', { doc, src: imagePath(src) })
  const ext = imagePath(src).split('.').pop()!.toLowerCase()
  const type = { svg: 'image/svg+xml', jpg: 'image/jpeg' }[ext] ?? `image/${ext}`
  if (ext === 'svg' || ext === 'gif' || bytes.byteLength < 1_500_000) return `data:${type};base64,${await readBase64(new Blob([bytes]))}`
  const img = new Image()
  img.src = await localImage(doc, src)
  await img.decode()
  const c = document.createElement('canvas')
  const scale = Math.min(1, 2400 / img.naturalWidth)
  c.width = Math.max(1, img.naturalWidth * scale)
  c.height = Math.max(1, img.naturalHeight * scale)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL(ext === 'png' ? 'image/webp' : 'image/jpeg', 0.92)
}

const dataUrl = async (url: string) => `data:font/woff2;base64,${await readBase64(await (await fetch(url)).blob())}`
let interFont: Promise<string> | undefined
const katexFonts = new Map<string, Promise<string>>()

/** 公式字体随文件一起带走。论文风格的正文也用这套 Computer Modern */
async function mathCss(all: boolean) {
  const faces = katexCss.match(/@font-face\s*\{[^}]*\}/g) ?? []
  const rules = katexCss.replace(/@font-face\s*\{[^}]*\}/g, '')
  const out = await Promise.all(
    faces.filter((f) => all || /KaTeX_Main\b/.test(f)).map(async (f) => {
      // 很小的字体在构建时已经被内联成 data 地址，其余的是文件路径
      const url = /url\(["']?((?:data:font\/woff2|[^"')]+\.woff2)[^"')]*)["']?\)/.exec(f)?.[1]
      if (!url) return ''
      if (!katexFonts.has(url)) katexFonts.set(url, url.startsWith('data:') ? Promise.resolve(url) : dataUrl(url))
      return `${f.slice(0, f.indexOf('src:'))}src:url(${await katexFonts.get(url)}) format("woff2")}`
    }),
  )
  return out.join('\n') + (all ? rules : '')
}

function meta(text: string) {
  const raw = frontMatter(text)?.raw ?? ''
  const get = (k: string) => new RegExp(`^${k}:[ \\t]*(.+)$`, 'mi').exec(raw)?.[1]?.trim().replace(/^["'[]+|["'\]]+$/g, '') ?? ''
  return { title: get('title'), by: [get('authors?'), get('date')].filter(Boolean).join('　·　') }
}

/** 导出时才需要的整理：标题锚点、目录、题头，以及帮助分页的标记 */
function polish(root: HTMLElement, doc: Doc, o: ExportOptions) {
  root.classList.remove('prose')
  anchors(root)
  const { title, by } = meta(doc.text)
  const first = root.querySelector<HTMLElement>(':scope > h1:first-child')
  if (first ? by : title) {
    const head = document.createElement('header')
    head.className = 'front'
    const h1 = first ?? Object.assign(document.createElement('h1'), { textContent: title })
    root.prepend(head)
    head.append(h1)
    if (by) head.append(Object.assign(document.createElement('p'), { className: 'by', textContent: by }))
  }
  if (o.toc && !root.querySelector('nav.toc')) {
    const nav = document.createElement('nav')
    nav.className = 'toc'
    fillToc(nav, root)
    const head = root.querySelector(':scope > .front, :scope > h1:first-child')
    if (nav.childElementCount) head ? head.after(nav) : root.prepend(nav)
  }
  root.querySelectorAll<HTMLElement>('.table').forEach((t) => {
    const n = t.querySelector('tr')?.childElementCount ?? 0
    t.classList.add(n <= 5 ? 'few' : n <= 8 ? 'many' : 'crowd')
    if (t.querySelectorAll('tr').length <= 12) t.classList.add('keep')
  })
  // 直接写出来的长网址允许在任意字符处换行，否则两端对齐时会撑开前一行
  root.querySelectorAll('a').forEach((a) => /^(https?:\/\/|www\.)/.test(a.textContent ?? '') && a.classList.add('url'))
  // 金额这类短数字不在单元格中间折行
  root.querySelectorAll<HTMLElement>('td').forEach((c) => (c.textContent ?? '').length <= 14 && /^[\s\d.,:%+\-–/¥$€£]+$/.test(c.textContent ?? '') && (c.style.whiteSpace = 'nowrap'))
  root.querySelectorAll('pre').forEach((p) => (p.textContent ?? '').split('\n').length <= 26 && p.classList.add('keep'))
  const h2 = [...root.querySelectorAll<HTMLElement>('h2')]
  // 作者自己编过号就不再加编号
  if (!h2.some((h) => /^\s*(\d|[一二三四五六七八九十]+[、.]|第[一二三四五六七八九十\d]+)/.test(h.textContent ?? ''))) {
    root.classList.add('numbered')
    let a = 0
    let b = 0
    // 编号写在标签上。用 CSS 计数器的话，标题外面多包一层就会从头数起
    for (const h of root.querySelectorAll<HTMLElement>(':scope > :is(h2, h3)')) {
      if (h.localName === 'h2') { h.dataset.no = String(++a); b = 0 } else if (a) h.dataset.no = `${a}.${++b}`
    }
  }
  if (o.theme === 'orange') h2.forEach((h) => {
    const s = document.createElement('span')
    s.className = 'tab'
    s.append(...h.childNodes)
    h.append(s)
  })
  const lead = [...root.children].find((e) => e.localName === 'p' && (e.textContent ?? '').trim().length > 40 && !e.querySelector('img'))
  if (lead && /^[\p{L}\p{N}]/u.test(lead.textContent!.trim()) && lead.firstChild?.nodeType === Node.TEXT_NODE) lead.classList.add('lead')
  if (o.format === 'pdf') {
    if (webkit) bind(root)
    root.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''))
    root.querySelectorAll('.footnote-backref').forEach((a) => a.remove())
  }
}

/** WebKit 不认 break-after: avoid，把标题和紧跟的一块包在一起，免得标题孤零零留在页底 */
const webkit = !/Chrome\//.test(navigator.userAgent)
function bind(root: HTMLElement) {
  const heading = (e: Element) => /^H[1-6]$/.test(e.tagName)
  const short = (e: Element) => e.matches('.keep, .diagram, .math, .alert, blockquote') || (e.localName === 'p' && (e.textContent ?? '').length < 500)
  for (const h of [...root.children].filter(heading)) {
    if (h.parentElement !== root) continue // 已经跟着上一级标题走了
    const group = document.createElement('div')
    group.className = 'keep bound'
    h.before(group)
    group.append(h)
    while (group.nextElementSibling && heading(group.nextElementSibling)) group.append(group.nextElementSibling)
    if (group.nextElementSibling && short(group.nextElementSibling)) group.append(group.nextElementSibling)
  }
  // 术语和它的第一条解释也不分开
  for (const t of root.querySelectorAll('dt')) {
    const meaning = t.nextElementSibling
    if (meaning?.localName !== 'dd') continue
    const group = document.createElement('div')
    group.className = 'keep'
    t.before(group)
    group.append(t, meaning)
  }
}

export interface Page { html: string; paper: Paper | null; width: number }

/** 正文只在内容、主题或网络图片开关变化时重新渲染，调整纸张和字号不必重来 */
let cache: { key: string; root: HTMLElement } | null = null
async function body(doc: Doc, o: ExportOptions) {
  const key = [doc.id, doc.rev, doc.path, o.theme, o.remote, o.toc, o.format].join('|')
  if (cache?.key !== key) {
    const root = await build(doc, { remote: o.format === 'html' || o.remote, theme: themeOf(o.theme) })
    polish(root, doc, o)
    cache = { key, root }
  }
  return cache.root
}

/** 生成一份独立网页。`view` 为预览时把页边距画在页面里，`height` 用于长页 */
export async function compose(doc: Doc, o: ExportOptions, view: 'preview' | 'file', height = 0): Promise<Page> {
  const theme = themeOf(o.theme)
  const root = await body(doc, o)
  const [, w, h] = PAPERS[o.paper]
  const [, top, side, bottom] = MARGINS[o.margin]
  const long = o.paper === 'long'
  const title = app.titleOf(doc)
  const css = [await sheet('core')]
  if (theme.base) css.push(await sheet(theme.base))
  css.push(await sheet(theme.id))
  const hasMath = !!root.querySelector('.katex')
  if (hasMath || theme.id === 'paper') css.push(await mathCss(hasMath))
  if (/Inter Export/.test(css.join('')) && !['github', 'github-dark', 'paper', 'magazine', 'newsprint'].includes(theme.id)) {
    interFont ??= dataUrl(inter)
    css.push(`@font-face{font-family:"Inter Export";font-weight:100 900;src:url(${await interFont}) format("woff2")}`)
  }
  let paper: Paper | null = null
  if (o.format === 'html') css.push(`:root{--zoom:${o.scale}}`)
  else {
    css.push(`:root{--scale:${o.scale * (o.paper === 'a5' ? 0.88 : 1)}${long ? '' : `;--tall:${h - top - bottom - 12}mm`}}`)
    const small = `font:8.5pt ${theme.font === 'serif' ? 'Georgia,"Songti SC","Noto Serif CJK SC",SimSun,serif' : '-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'};color:${theme.muted}`
    const text = title.replace(/[\\"]/g, '\\$&').replace(/\s+/g, ' ')
    const marks = o.furniture && !long ? `@bottom-center{content:counter(page) " / " counter(pages);${small}}@top-left{content:"${text}";${small}}` : ''
    paper = {
      width: w,
      height: long ? Math.min(Math.max(height, 60), 5000) : h,
      margin: long ? [0, 0, 0, 0] : [top, side, bottom, side],
      ink: { background: theme.bg, color: theme.muted, title: text, numbers: !!marks },
    }
    // iOS 的打印按自己的比例排版。把版面撑到纸的宽度，左右边距画在网页里，比例才和预览一致
    const native = mobile && view === 'file'
    css.push(
      native ? `html{min-width:${w}mm}` : '',
      native && !long ? `body{padding:0 ${side}mm}` : '',
      `@page{size:${paper.width}mm ${paper.height}mm;margin:${native ? 0 : paper.margin.map((m) => `${m}mm`).join(' ')};background:${theme.bg};${marks}}`,
      marks ? '@page:first{@top-left{content:none}}' : '',
      long || view === 'preview' ? `body{padding:${top}mm ${side}mm ${bottom}mm}` : '',
      // 长页只有一张纸，手动分页在这里没有意义
      long ? '.page-break{display:none}' : '',
    )
  }
  const html = `<!doctype html>
<html lang="zh-CN" class="${o.format === 'html' ? 'web' : 'page'} theme-${theme.id}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="MarkdownXF">
<title>${esc(title)}</title>
<style>${css.join('\n').replace(/<\/style/gi, '<\\/style')}</style>
</head>
<body>
${root.outerHTML}
</body>
</html>
`
  return { html, paper, width: o.format === 'html' ? 900 : (w * 96) / 25.4 }
}

/** 富文本拷贝，粘贴到 Word、邮件或公众号编辑器时保留格式 */
export async function copyRich(doc: Doc) {
  const root = await build(doc, { mathml: true })
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([root.innerHTML], { type: 'text/html' }),
      'text/plain': new Blob([doc.text], { type: 'text/plain' }),
    }),
  ])
  app.say('已拷贝，可以粘贴到 Word 或邮件')
}

/** 在看不见的框架里排一次版，量出正文总高度，单位毫米 */
export async function measure(html: string, width: number): Promise<number> {
  const f = document.createElement('iframe')
  f.setAttribute('sandbox', 'allow-same-origin')
  f.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:100px;border:0;visibility:hidden`
  f.srcdoc = html
  document.body.append(f)
  try {
    await new Promise((ok) => (f.onload = ok))
    return (await settled(f)) / (96 / 25.4)
  } finally {
    f.remove()
  }
}

/** 等字体和图片就绪后返回内容高度，单位像素 */
export async function settled(f: HTMLIFrameElement): Promise<number> {
  const d = f.contentDocument
  if (!d) return 0
  const wait = Promise.all([d.fonts.ready, ...[...d.images].map((i) => i.decode().catch(() => {}))])
  await Promise.race([wait, new Promise((r) => setTimeout(r, 8000))])
  return Math.ceil(d.body.getBoundingClientRect().height)
}

/** 返回保存位置，用户取消时返回空 */
export async function exportFile(doc: Doc, o: ExportOptions): Promise<string | null> {
  const long = o.format === 'pdf' && o.paper === 'long'
  let page = await compose(doc, o, 'file', 100)
  // 长页要先知道总高度，留两毫米余量避免多出一张空白页
  if (long) page = await compose(doc, o, 'file', (await measure(page.html, page.width)) + 2)
  return call('export_doc', { name: app.titleOf(doc), html: page.html, paper: page.paper })
}
