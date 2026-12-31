import base from '../styles/base.css?inline'
import prose from '../styles/prose.css?inline'
import { call } from './api'
import { app, type Doc } from './app.svelte'
import { isRemote, render } from './markdown'
import { diagram, highlight, localImage, math } from './rich'
import { esc } from './util'

/** 渲染成不依赖应用的完整内容：图片内嵌，公式转 MathML，图表转 SVG */
async function build(doc: Doc, mathml: boolean): Promise<HTMLElement> {
  const root = document.createElement('article')
  root.className = 'prose'
  root.append(render(doc.text))
  root.style.cssText = 'position:fixed;left:-9999px;width:720px'
  document.body.append(root)
  try {
    const jobs: Promise<unknown>[] = []
    root.querySelectorAll<HTMLElement>('.math').forEach((m) => {
      const source = m.textContent ?? ''
      jobs.push(math(m, source, !!m.dataset.display).then(() => {
        const only = m.querySelector('math')
        if (mathml && only) m.replaceChildren(only)
      }))
    })
    root.querySelectorAll<HTMLElement>('pre').forEach((p) => {
      const code = p.querySelector('code')
      if (code) jobs.push(highlight(code.textContent ?? '', p.dataset.lang ?? '').then((f) => f && code.replaceChildren(f)))
    })
    root.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
      const src = img.dataset.src ?? ''
      img.removeAttribute('data-src')
      if (isRemote(src) || src.startsWith('data:')) img.src = src
      else if (doc.path)
        jobs.push(localImage(doc.path, src).then(async (u) => {
          img.src = await toData(await (await fetchBlob(u)).slice())
          await img.decode().catch(() => {})
        }, () => img.replaceWith(img.alt)))
    })
    await Promise.all(jobs)
    for (const d of root.querySelectorAll<HTMLElement>('.diagram')) await diagram(d, d.textContent ?? '', false)
    root.querySelectorAll('[data-line]').forEach((e) => e.removeAttribute('data-line'))
    root.querySelectorAll('input.check').forEach((e) => e.setAttribute('disabled', ''))
  } finally {
    root.remove()
    root.removeAttribute('style')
  }
  return root
}

/** 应用内的 CSP 不放行 fetch(blob:)，改用画布之外的 XHR 也不行，所以直接从图片元素取数据 */
const fetchBlob = (url: string) =>
  new Promise<Blob>((ok, no) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      const scale = Math.min(1, 2400 / img.naturalWidth)
      c.width = Math.max(1, img.naturalWidth * scale)
      c.height = Math.max(1, img.naturalHeight * scale)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      c.toBlob((b) => (b ? ok(b) : no(new Error('图片无法导出'))), 'image/webp', 0.92)
    }
    img.onerror = () => no(new Error('图片无法读取'))
    img.src = url
  })
const toData = (b: Blob) =>
  new Promise<string>((ok) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result))
    r.readAsDataURL(b)
  })

export async function exportHtml(doc: Doc) {
  const root = await build(doc, true)
  const title = app.titleOf(doc)
  const css = `${base.slice(0, base.indexOf('*, *::before'))}\n${prose}
body{margin:0;background:var(--bg);font-family:var(--font-ui);-webkit-font-smoothing:antialiased}
.prose{max-width:720px;margin:0 auto;padding:64px 24px 96px;--size:17px}
input.check{width:1.05em;height:1.05em;accent-color:var(--accent);vertical-align:-.12em}
@media print{.prose{padding:0}}`
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${css}</style>
</head>
<body>
${root.outerHTML}
</body>
</html>
`
  const path = await call('export_file', { name: doc.name, ext: 'html', content: html })
  if (path) app.say('已导出 HTML')
}

/** 富文本拷贝，粘贴到 Word、邮件或公众号编辑器时保留格式 */
export async function copyRich(doc: Doc) {
  const root = await build(doc, true)
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([root.innerHTML], { type: 'text/html' }),
      'text/plain': new Blob([doc.text], { type: 'text/plain' }),
    }),
  ])
  app.say('已拷贝，可以粘贴到 Word 或邮件')
}

/** 打印始终用浅色排版，内容放进独立容器，不受当前视图影响 */
export async function print(doc: Doc) {
  const root = await build(doc, false)
  const theme = document.documentElement.dataset.theme
  const title = document.title
  const page = document.createElement('div')
  page.id = 'print'
  page.append(root)
  document.body.append(page)
  document.body.classList.add('printing')
  document.documentElement.dataset.theme = 'light'
  document.title = doc.name
  const restore = () => {
    page.remove()
    document.body.classList.remove('printing')
    document.documentElement.dataset.theme = theme
    document.title = title
  }
  window.addEventListener('afterprint', restore, { once: true })
  await new Promise((r) => setTimeout(r, 60))
  window.print()
}
