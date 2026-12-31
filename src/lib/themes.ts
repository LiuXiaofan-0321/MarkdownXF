export interface ExportOptions {
  format: 'pdf' | 'html'; theme: string
  paper: 'a4' | 'a5' | 'letter' | 'long'; margin: 'narrow' | 'normal' | 'wide'
  scale: number; toc: boolean; furniture: boolean; remote: boolean
}
export const EXPORT: ExportOptions = {
  format: 'pdf', theme: 'github', paper: 'a4', margin: 'normal', scale: 1, toc: false, furniture: true, remote: true,
}

export interface Theme {
  id: string; name: string; hint: string
  /** 先加载这一份样式再叠加自己的 */
  base?: string
  dark?: boolean
  bg: string; soft: string; fg: string; muted: string; line: string; accent: string
  font: 'sans' | 'serif'
}
export const THEMES: Theme[] = [
  { id: 'github', name: 'GitHub', hint: '和仓库里看到的 README 一致', bg: '#ffffff', soft: '#f6f8fa', fg: '#1f2328', muted: '#59636e', line: '#d1d9e0', accent: '#0969da', font: 'sans' },
  { id: 'github-dark', name: 'GitHub 深色', hint: '整页深色，适合屏幕阅读', base: 'github', dark: true, bg: '#0d1117', soft: '#151b23', fg: '#f0f6fc', muted: '#9198a1', line: '#3d444d', accent: '#4493f8', font: 'sans' },
  { id: 'apple', name: '清简', hint: '大标题、圆角和留白', bg: '#ffffff', soft: '#f5f5f7', fg: '#1d1d1f', muted: '#6a6a70', line: '#dcdce0', accent: '#0066d6', font: 'sans' },
  { id: 'paper', name: '学术论文', hint: 'LaTeX 字体、自动编号、三线表', bg: '#ffffff', soft: '#f7f7f7', fg: '#111111', muted: '#555555', line: '#999999', accent: '#123b7a', font: 'serif' },
  { id: 'magazine', name: '杂志', hint: '暖白纸、首字下沉', bg: '#fffdf8', soft: '#f7f1e6', fg: '#26221d', muted: '#857a6c', line: '#e2d9ca', accent: '#b4492b', font: 'serif' },
  { id: 'newsprint', name: '报刊', hint: '新闻纸底色与粗线', bg: '#f3f2ee', soft: '#e8e6df', fg: '#1f0909', muted: '#5d5751', line: '#c5c1b8', accent: '#065588', font: 'serif' },
  { id: 'report', name: '商务报告', hint: '藏青主色，标题带色块', bg: '#ffffff', soft: '#f3f6fb', fg: '#12264f', muted: '#5d6b82', line: '#d8dfea', accent: '#1f56c5', font: 'sans' },
  { id: 'orange', name: '橙心', hint: '公众号常见的暖色排版', bg: '#ffffff', soft: '#fff7f0', fg: '#3b3a39', muted: '#8b7a6c', line: '#f3dcc8', accent: '#e8650d', font: 'sans' },
  { id: 'night', name: '夜航', hint: '深蓝底与霓虹色点缀，适合技术分享', dark: true, bg: '#0f1422', soft: '#171f33', fg: '#dfe5f3', muted: '#8e9ab5', line: '#2b3550', accent: '#7aa2ff', font: 'sans' },
]
export const themeOf = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0]!

export const PAPERS = { a4: ['A4', 210, 297], a5: ['A5', 148, 210], letter: ['Letter', 215.9, 279.4], long: ['长页', 210, 0] } as const
/** 页边距，毫米：上、左右、下 */
export const MARGINS = { narrow: ['窄', 12, 12, 14], normal: ['标准', 19, 18, 20], wide: ['宽', 27, 28, 28] } as const
