export interface DiffRow { kind: 'same' | 'add' | 'del'; text: string }

/** 按行比较：先去掉相同首尾，中间用最长公共子序列。del 只在 a 中，add 只在 b 中。 */
export function compare(a: string, b: string): DiffRow[] {
  const x = a.split('\n')
  const y = b.split('\n')
  let s = 0
  while (s < x.length && s < y.length && x[s] === y[s]) s++
  let e = 0
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  const m = x.slice(s, x.length - e)
  const n = y.slice(s, y.length - e)
  const row = (kind: DiffRow['kind']) => (text: string): DiffRow => ({ kind, text })
  const mid: DiffRow[] = []
  if (m.length * n.length > 4_000_000) mid.push(...m.map(row('del')), ...n.map(row('add')))
  else {
    const w = n.length + 1
    const t = new Uint32Array((m.length + 1) * w)
    for (let i = m.length - 1; i >= 0; i--)
      for (let j = n.length - 1; j >= 0; j--)
        t[i * w + j] = m[i] === n[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!)
    let i = 0
    let j = 0
    while (i < m.length || j < n.length) {
      if (i < m.length && j < n.length && m[i] === n[j]) mid.push({ kind: 'same', text: m[i++]! }), j++
      else if (i < m.length && (j >= n.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) mid.push({ kind: 'del', text: m[i++]! })
      else mid.push({ kind: 'add', text: n[j++]! })
    }
  }
  return [...x.slice(0, s).map(row('same')), ...mid, ...x.slice(x.length - e).map(row('same'))]
}
