import { expect, test } from 'vitest'
import { compare } from '../src/lib/diff'
import { frontMatter, outline, plain, safeStyle, slug } from '../src/lib/markdown'
import { countWords, minimalChange, period, when } from '../src/lib/util'

test('字数按中文字和西文词计算', () => {
  expect(countWords('你好 world，it’s 2026 年')).toBe(6)
  expect(countWords('')).toBe(0)
})
test('最小改动只替换不同的中段', () => {
  for (const [a, b] of [['abcdef', 'abXYef'], ['aaa', 'aa'], ['', 'x'], ['同', '同']] as const) {
    const c = minimalChange(a, b)
    expect(a.slice(0, c.from) + c.insert + a.slice(c.to)).toBe(b)
  }
  expect(minimalChange('abcdef', 'abXYef')).toEqual({ from: 2, to: 4, insert: 'XY' })
})
test('列表时间', () => {
  const now = new Date(2026, 5, 18, 12).getTime()
  expect(when(new Date(2026, 5, 18, 9, 5).getTime(), now)).toBe('09:05')
  expect(when(new Date(2026, 5, 17, 23).getTime(), now)).toBe('昨天')
  expect(when(new Date(2025, 0, 2).getTime(), now)).toBe('2025/1/2')
  expect(period(new Date(2026, 5, 13).getTime(), now)).toBe('过去 7 天')
})
test('大纲跳过代码块和元数据', () => {
  const text = '---\ntitle: x\n# 不是标题\n---\n# 一\n```\n# 注释\n```\n## **二** `码`\n'
  expect(frontMatter(text)?.lines).toBe(4)
  expect(outline(text)).toEqual([{ level: 1, text: '一', line: 5 }, { level: 2, text: '二 码', line: 9 }])
  expect(plain('[链接](x) 和 *强调*')).toBe('链接 和 强调')
})
test('按行比较可以还原两侧', () => {
  const a = '一\n二\n三\n四'
  const b = '一\n二改\n三\n新\n四'
  const rows = compare(a, b)
  expect(rows.filter((r) => r.kind !== 'add').map((r) => r.text).join('\n')).toBe(a)
  expect(rows.filter((r) => r.kind !== 'del').map((r) => r.text).join('\n')).toBe(b)
})

test('行内样式只留排版用的，不能引用外部资源或盖住别处', () => {
  expect(safeStyle('color: red; text-align:center')).toBe('color:red;text-align:center')
  expect(safeStyle('position:fixed;inset:0;z-index:9;color:#d1242f')).toBe('color:#d1242f')
  expect(safeStyle('background:url(https://evil.example/a.png)')).toBe('')
  expect(safeStyle('background:image-set("https://evil.example/a.png" 1x);width:50%')).toBe('width:50%')
  expect(safeStyle('margin-left:-9999px; margin-top: 4px')).toBe('margin-top:4px')
  expect(safeStyle('color:var(--x);font-family:\\75rl(x)')).toBe('')
})

test('标题锚点与 GitHub 一致', () => {
  expect(slug('Hello, World! 你好')).toBe('hello-world-你好')
  expect(slug('  1.2 `code` & more ')).toBe('12-code--more')
})
