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
export async function diagram(el: HTMLElement, source: string) {
  mermaid ??= import('mermaid').then((m) => m.default)
  const m = await mermaid
  const dark = document.documentElement.dataset.theme === 'dark'
  m.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: getComputedStyle(document.body).fontFamily,
    themeVariables: dark
      ? { darkMode: true, background: '#28282b', primaryColor: '#3a3a3e', primaryTextColor: '#f2f2f5', primaryBorderColor: '#5c5c63', lineColor: '#8e8e93', secondaryColor: '#2f3b4d', tertiaryColor: '#2c2c2e', fontSize: '14px' }
      : { background: '#f5f5f7', primaryColor: '#ffffff', primaryTextColor: '#1d1d1f', primaryBorderColor: '#c9c9cf', lineColor: '#8e8e93', secondaryColor: '#e5f0ff', tertiaryColor: '#ffffff', fontSize: '14px' },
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

const images = new Map<string, Promise<string>>()
const MIME: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg' }

/** 本地图片读成 blob 地址并缓存 */
export function localImage(doc: string, src: string): Promise<string> {
  let path = src
  try {
    path = decodeURIComponent(src)
  } catch {
    /* 文件名本身含 % 时按原样读取 */
  }
  path = path.replace(/[?#].*$/, '')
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
