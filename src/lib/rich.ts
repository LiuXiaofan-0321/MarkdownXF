/** 按需加载的渲染：代码高亮、公式、图表、图片。没用到时不占启动时间。 */
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { classHighlighter, highlightTree } from '@lezer/highlight'
import { call } from './api'
import { isRemote } from './markdown'

export async function highlight(code: string, lang: string): Promise<DocumentFragment | null> {
  const desc = lang && LanguageDescription.matchLanguageName(languages, lang, true)
  if (!desc || code.length > 200_000) return null
  const support = await desc.load()
  const out = document.createDocumentFragment()
  let pos = 0
  const text = (to: number) => to > pos && out.append(code.slice(pos, to))
  highlightTree(support.language.parser.parse(code), classHighlighter, (from, to, cls) => {
    text(from)
    const s = document.createElement('span')
    s.className = cls
    s.textContent = code.slice(from, to)
    out.append(s)
    pos = to
  })
  text(code.length)
  return out
}

let katex: Promise<typeof import('katex').default> | undefined
export async function math(el: HTMLElement, source: string, display: boolean) {
  katex ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default)
  ;(await katex).render(source, el, { displayMode: display, throwOnError: false, errorColor: 'var(--red)' })
}

let mermaid: Promise<typeof import('mermaid').default> | undefined
let count = 0
/** 图表配色跟随所在页面，导出时跟随所选风格 */
export interface Palette { dark?: boolean; bg: string; soft: string; fg: string; line: string; accent: string }
const SCREEN: Record<'light' | 'dark', Palette> = {
  light: { bg: '#ffffff', soft: '#f5f5f7', fg: '#1d1d1f', line: '#c9c9cf', accent: '#007aff' },
  dark: { dark: true, bg: '#3a3a3e', soft: '#28282b', fg: '#f2f2f5', line: '#5c5c63', accent: '#0a84ff' },
}
export async function diagram(el: HTMLElement, source: string, p: Palette = SCREEN[document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light']) {
  mermaid ??= import('mermaid').then((m) => m.default)
  const m = await mermaid
  m.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: getComputedStyle(document.body).fontFamily,
    themeVariables: {
      darkMode: !!p.dark, background: p.soft, primaryColor: p.bg, primaryTextColor: p.fg, primaryBorderColor: p.line, lineColor: '#8e8e93',
      secondaryColor: mix(p.accent, p.bg, 0.16), tertiaryColor: p.soft, textColor: p.fg, titleColor: p.fg, noteBkgColor: mix(p.accent, p.bg, 0.14), noteTextColor: p.fg,
      noteBorderColor: p.line, edgeLabelBackground: p.soft, clusterBkg: p.soft, clusterBorder: p.line, actorBkg: p.bg, actorBorder: p.line, actorTextColor: p.fg, fontSize: '14px',
    },
  })
  try {
    const { svg } = await m.render(`diagram-${++count}`, source)
    el.innerHTML = svg
    el.classList.remove('failed')
  } catch {
    document.getElementById(`ddiagram-${count}`)?.remove()
    el.textContent = source
    el.classList.add('failed')
  }
}

const mix = (a: string, b: string, t: number) =>
  '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * t + parseInt(b.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('')

const images = new Map<string, Promise<string>>()
const MIME: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg' }

export function imagePath(src: string) {
  let path = src
  try {
    path = decodeURIComponent(src)
  } catch {
    /* 文件名本身含 % 时按原样读取 */
  }
  return path.replace(/[?#].*$/, '')
}

/** 本地图片读成 blob 地址并缓存 */
export function localImage(doc: string, src: string): Promise<string> {
  const path = imagePath(src)
  const key = `${doc.replace(/[^\\/]*$/, '')}|${path}`
  let url = images.get(key)
  if (!url) {
    const ext = path.split('.').pop()!.toLowerCase()
    url = call('read_image', { doc, src: path }).then((b) =>
      URL.createObjectURL(new Blob([b], { type: MIME[ext] ?? `image/${ext}` })),
    )
    url.catch(() => images.delete(key))
    images.set(key, url)
    if (images.size > 200) {
      const [old, value] = images.entries().next().value!
      images.delete(old)
      void value.then(URL.revokeObjectURL, () => {})
    }
  }
  return url
}

export function loadImage(img: HTMLImageElement, doc: string | null, src: string, remote: boolean) {
  const fail = (text: string, retry = false) => {
    const box = document.createElement('span')
    box.className = 'no-image'
    box.textContent = text
    if (retry) {
      box.classList.add('tap')
      box.onclick = (e) => {
        e.stopPropagation()
        img.src = src
        box.replaceWith(img)
      }
    }
    img.replaceWith(box)
  }
  img.decoding = 'async'
  img.onerror = () => fail(`图片无法显示${img.alt ? ` · ${img.alt}` : ''}`)
  if (/^data:image\//i.test(src)) img.src = src
  else if (isRemote(src)) {
    if (remote) img.src = src
    else queueMicrotask(() => fail(`网络图片 · 点按加载${img.alt ? `「${img.alt}」` : ''}`, true))
  } else if (!doc) queueMicrotask(() => fail('保存文稿后显示图片'))
  else localImage(doc, src).then((u) => (img.src = u), () => fail(`找不到图片 · ${src}`))
}
