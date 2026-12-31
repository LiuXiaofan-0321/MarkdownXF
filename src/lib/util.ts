export const windows = typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')

export const base = (path: string) => path.split(/[\\/]/).pop() ?? path
export const stem = (path: string) => base(path).replace(/\.[^.]+$/, '')
export const samePath = (a: string | null, b: string | null) => !!a && !!b && pathKey(a) === pathKey(b)
export const pathKey = (p: string) => (windows ? p.replaceAll('/', '\\').toLowerCase() : p)
export const parent = (rel: string) => rel.split('/').slice(0, -1).join('/')
export const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function debounce(ms: number, run: () => void) {
  let t: ReturnType<typeof setTimeout> | undefined
  const f = () => {
    clearTimeout(t)
    t = setTimeout(() => ((t = undefined), run()), ms)
  }
  f.flush = () => {
    if (t !== undefined) {
      clearTimeout(t)
      t = undefined
      run()
    }
  }
  return f
}

const DAY = 86400000
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)

/** 列表里的时间：今天显示时刻，一周内显示星期，更早显示日期 */
export function when(t: number, now = Date.now()) {
  const d = new Date(t)
  const days = Math.round((midnight(now) - midnight(t)) / DAY)
  if (days <= 0) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (days === 1) return '昨天'
  if (days < 7) return d.toLocaleDateString('zh-CN', { weekday: 'long' })
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return sameYear ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

export function period(t: number, now = Date.now()) {
  const days = Math.round((midnight(now) - midnight(t)) / DAY)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  if (days < 7) return '过去 7 天'
  if (days < 30) return '过去 30 天'
  const d = new Date(t)
  return d.getFullYear() === new Date(now).getFullYear() ? `${d.getMonth() + 1}月` : `${d.getFullYear()}年`
}

export function ago(t: number, now = Date.now()) {
  const m = Math.floor((now - t) / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  if (m < 1440) return `${Math.floor(m / 60)} 小时前`
  return when(t, now)
}

/** 中文按字、西文按词 */
export function countWords(text: string) {
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0
  const words = text.match(/[\p{Script=Latin}\p{N}]+(?:['’-][\p{Script=Latin}\p{N}]+)*/gu)?.length ?? 0
  return cjk + words
}

/** 首尾相同部分保持不动，只替换中间，光标和滚动位置不会跳 */
export function minimalChange(a: string, b: string) {
  let from = 0
  const max = Math.min(a.length, b.length)
  while (from < max && a[from] === b[from]) from++
  let end = 0
  while (end < max - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) }
}

export const readBase64 = (blob: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] ?? '')
    r.onerror = () => no(r.error)
    r.readAsDataURL(blob)
  })
