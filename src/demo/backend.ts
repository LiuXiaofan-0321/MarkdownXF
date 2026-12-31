/** 浏览器里的演示后端：文件存在内存中，接口行为与 Rust 端一致，供界面预览和自动测试使用。 */
import type { Boot, Delta, FileDoc, Format, Hit, Library, Note, SyncInfo } from '../lib/api'
import { compare } from '../lib/diff'
import { WELCOME } from '../lib/welcome'
import { landscape } from './landscape.js'

const ROOT = '/Users/me/我的笔记'
const DAY = 86400000
const now = Date.now()
interface File { text: string; time: number; format: Format }
const LF: Format = { encoding: 'UTF-8', bom: false, eol: '\n' }
const files = new Map<string, File>()
const folders = new Set<string>()
const images = new Map<string, Blob>()
const versions = new Map<string, { id: string; time: number; text: string }[]>()
const drafts = new Map<string, unknown>()
const listeners = new Map<string, ((p: unknown) => void)[]>()
let state: Record<string, unknown> = {}
let sync: SyncInfo | null = null
let remote: string | null = null
const params = new URLSearchParams(location.search)

const put = (rel: string, text: string, age = 0) => {
  const dir = rel.split('/').slice(0, -1)
  dir.forEach((_, i) => folders.add(dir.slice(0, i + 1).join('/')))
  files.set(`${ROOT}/${rel}`, { text, time: now - age, format: LF })
}
const hash = (s: string) => {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(16)
}

function note(path: string, f: File): Note {
  const rel = path.slice(ROOT.length + 1)
  const body = f.text.replace(/^---\n[\s\S]*?\n---\n/, '')
  const title = /^# (.+)$/m.exec(body)?.[1] ?? rel.split('/').pop()!.replace(/\.md$/, '')
  const excerpt = body.replace(/^# .+$/m, '').replace(/```[\s\S]*?```/g, '').replace(/!\[.*?\]\(.*?\)/g, '').replace(/^[\s>#*-]+(\[.\])?/gm, '').replace(/[*`|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
  const image = /!\[.*?\]\((.*?)\)/.exec(body)?.[1] ?? null
  const meta = /^---\n[\s\S]*?tags: \[(.*?)\]/.exec(f.text)?.[1]?.split(/,\s*/) ?? []
  const tags = [...new Set([...meta, ...[...body.matchAll(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gmu)].map((m) => m[1]!)])]
  return { rel, path, title, excerpt, image, tags, modified: f.time }
}
const inside = (p: string) => p.startsWith(ROOT + '/')
const snapshot = (): Library => ({
  root: ROOT, name: '我的笔记', folders: [...folders].sort(),
  notes: [...files].filter(([p]) => inside(p)).map(([p, f]) => note(p, f)),
})
const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((f) => f(structuredClone(payload)))
const delta = (upsert: string[], remove: string[] = []) =>
  emit('library', {
    upsert: upsert.filter(inside).map((p) => note(p, files.get(p)!)), remove: remove.map((p) => p.slice(ROOT.length + 1)), folders: [...folders].sort(),
  } satisfies Delta)
const fail = (kind: string, message: string) => { throw { kind, message } }
const file = (path: string) => files.get(path) ?? fail('not_found', '找不到这个文件，它可能已被移动或删除')
const doc = (path: string, f: File): FileDoc => ({ path, text: f.text, format: f.format, hash: hash(f.text), modified: f.time, readonly: false })
function free(dir: string, name: string) {
  const s = name.replace(/[\\/:*?"<>|]/g, ' ').trim() || '未命名笔记'
  let p = `${dir}/${s}.md`
  for (let i = 2; files.has(p); i++) p = `${dir}/${s} ${i}.md`
  return p
}
const dirOf = (folder: string) => (folder ? `${ROOT}/${folder}` : ROOT)
function move(from: string, to: string) {
  if (from === to) return to
  if (files.has(to)) fail('exists', '这个位置已有同名项目')
  files.set(to, file(from)!)
  files.delete(from)
  delta([to], [from])
  return to
}

const commands: Record<string, (a: any) => unknown> = {
  boot: (): Boot => ({
    state: { settings: { theme: params.get('theme') ?? 'light' }, ...state }, library: params.has('welcome') ? null : snapshot(), missing: null,
    open: params.getAll('open'), recents: [], drafts: [], version: '1.0.1',
  }),
  save_state: ({ state: s }) => void (state = s),
  choose_library: () => snapshot(),
  default_library: () => {
    files.clear()
    folders.clear()
    return snapshot()
  },
  choose_files: () => ['/Users/me/下载/课程讲义.md'],
  open_doc: ({ path }) => doc(path, file(path)!),
  resolve_link: ({ doc: d, href }) => {
    const p = new URL(href, `file://${d}`).pathname
    return files.has(decodeURIComponent(p)) ? decodeURIComponent(p) : fail('not_found', '找不到链接指向的文稿')
  },
  save_doc: ({ path, text, format, expected }) => {
    const old = files.get(path)
    if (expected && old && hash(old.text) !== expected) fail('conflict', '文件已被其他程序修改')
    if (old) versions.set(path, [{ id: `${Date.now()}-a`, time: Date.now(), text: old.text }, ...(versions.get(path) ?? [])].slice(0, 20))
    const f = { text, time: Date.now(), format }
    files.set(path, f)
    delta([path])
    return doc(path, f)
  },
  save_as: ({ name, text, format }) => {
    const path = free('/Users/me/桌面', name)
    files.set(path, { text, time: Date.now(), format })
    return doc(path, files.get(path)!)
  },
  export_file: ({ name, ext, content }) => ((window as any).exported = content, `/Users/me/桌面/${name}.${ext}`),
  create_note: ({ folder, name, text }) => {
    const p = free(dirOf(folder), name)
    files.set(p, { text, time: Date.now(), format: LF })
    delta([p])
    return p
  },
  rename_note: ({ path, name, numbered }) => {
    const dir = path.slice(0, path.lastIndexOf('/'))
    const to = `${dir}/${name.replace(/[\\/:*?"<>|]/g, ' ').trim()}.md`
    return move(path, numbered && to !== path && files.has(to) ? free(dir, name) : to)
  },
  move_note: ({ path, folder }) => move(path, `${dirOf(folder)}/${path.split('/').pop()}`),
  delete_note: ({ path }) => (files.delete(path), delta([], [path])),
  create_folder: ({ parent, name }) => {
    const rel = parent ? `${parent}/${name}` : name
    if (folders.has(rel)) fail('exists', '这个位置已有同名文件夹')
    folders.add(rel)
    delta([])
    return rel
  },
  rename_folder: ({ folder, name }) => {
    const to = [...folder.split('/').slice(0, -1), name].join('/')
    for (const f of [...folders]) if (f === folder || f.startsWith(folder + '/')) folders.delete(f), folders.add(to + f.slice(folder.length))
    const list = [...files.keys()].filter((p) => p.startsWith(`${dirOf(folder)}/`))
    for (const p of list) move(p, dirOf(to) + p.slice(dirOf(folder).length))
    delta([])
    return to
  },
  delete_folder: ({ folder }) => {
    const list = [...files.keys()].filter((p) => p.startsWith(`${dirOf(folder)}/`))
    list.forEach((p) => files.delete(p))
    for (const f of [...folders]) if (f === folder || f.startsWith(folder + '/')) folders.delete(f)
    delta([], list)
  },
  search: ({ query }) => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const out: (Hit & { s: number })[] = []
    for (const [path, f] of files) {
      if (!inside(path)) continue
      const n = note(path, f)
      const all = `${n.title}\n${f.text}`.toLowerCase()
      if (!terms.every((t: string) => all.includes(t))) continue
      const lines = f.text.split('\n')
      const i = Math.max(0, lines.findIndex((l) => l.toLowerCase().includes(terms[0])))
      out.push({ path, rel: n.rel, title: n.title, snippet: lines[i] ?? '', line: i + 1, count: all.split(terms[0]).length - 1, s: n.title.toLowerCase().includes(terms[0]) ? 1 : 0 })
    }
    return out.sort((a, b) => b.s - a.s)
  },
  read_image: async ({ doc: d, src }) => {
    const p = `${d.slice(0, d.lastIndexOf('/'))}/${src.replace(/^\.\//, '')}`
    const b = images.get(p) ?? fail('not_found', '找不到图片')
    return (b as Blob).arrayBuffer()
  },
  save_image: ({ doc: d, ext, data }) => {
    const name = `${hash(data)}.${ext}`
    images.set(`${d.slice(0, d.lastIndexOf('/'))}/assets/${name}`, new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]))
    return `./assets/${name}`
  },
  open_external: ({ url }) => void ((window as any).opened = url),
  reveal: () => {},
  versions: ({ path }) => (versions.get(path) ?? []).map((v) => ({ id: v.id, time: v.time, size: v.text.length * 3 })),
  read_version: ({ path, id }) => versions.get(path)!.find((v) => v.id === id)!.text,
  save_draft: ({ draft }) => void drafts.set(draft.id, draft),
  drop_draft: ({ id }) => void drafts.delete(id),
  sync_status: () => sync,
  sync_bind: ({ repo, branch, token }) => {
    if (token === 'bad') fail('auth', '访问令牌无效或已过期，请重新填写')
    return (sync = { repo, branch: branch || 'main', private: true, lastSync: 0, pending: files.size, conflicts: [] })
  },
  sync_unbind: () => void (sync = null),
  sync_now: async () => {
    await new Promise((r) => setTimeout(r, 300))
    const rel = '旅行手记/周末露营.md'
    const mine = files.get(`${ROOT}/${rel}`)?.text
    if (remote === null && mine?.includes('周六早上')) {
      remote = mine.replace('周六早上七点', '周六早上八点')
      sync = { ...sync!, lastSync: Date.now(), pending: 0, conflicts: [rel] }
      return { pulled: 0, pushed: files.size - 1, merged: 0, conflicts: 1 }
    }
    sync = { ...sync!, lastSync: Date.now(), pending: 0 }
    return { pulled: 0, pushed: 1, merged: 0, conflicts: sync.conflicts.length }
  },
  sync_versions: ({ rel }) => ({ local: files.get(`${ROOT}/${rel}`)!.text, remote }),
  sync_resolve: ({ rel, choice, text }) => {
    const p = `${ROOT}/${rel}`
    if (choice === 'both') {
      const copy = p.replace('.md', ' (云端副本).md')
      files.set(copy, { text: remote!, time: Date.now(), format: LF })
      delta([copy])
    } else if (choice !== 'local') {
      files.set(p, { text: choice === 'merged' ? text : remote!, time: Date.now(), format: LF })
      delta([p])
      emit('disk', [{ path: p, hash: hash(files.get(p)!.text) }])
    }
    sync = { ...sync!, conflicts: [] }
  },
}

export async function call(name: string, args: unknown) {
  await Promise.resolve()
  return structuredClone(await commands[name]!(args ?? {}))
}
export function listen(name: string, run: (p: unknown) => void) {
  listeners.set(name, [...(listeners.get(name) ?? []), run])
}

/** 测试用：模拟别的程序改了文件 */
Object.assign(window, {
  demo: {
    files, drafts, compare, emit,
    edit(path: string, text: string | null) {
      if (text === null) files.delete(path)
      else files.set(path, { text, time: Date.now(), format: LF })
      if (inside(path)) delta(text === null ? [] : [path], text === null ? [path] : [])
      emit('disk', [{ path, hash: text === null ? null : hash(text) }])
    },
  },
})

const cover: string = landscape()
images.set(`${ROOT}/旅行手记/assets/morning.jpg`, new Blob([Uint8Array.from(atob(cover.split(',')[1]!), (c) => c.charCodeAt(0))]))
put('旅行手记/湖畔的清晨.md', `---
tags: [旅行, 摄影]
---
# 湖畔的清晨

![清晨的湖面](./assets/morning.jpg)

五点半，被窗外的鸟鸣叫醒。推开木屋的门，湖面还浮着一层薄雾，远处的雪山刚刚接住了**第一缕阳光**。

## 在水面上

租了一艘橙色的小船，从北岸慢慢划向湖心。桨叶入水的声音很轻，身后的波纹把整座山的倒影揉碎了，又一点点拼回去。

> 在湖心停桨的那几分钟，第一次听清了对岸的风声。

## 下次出发前

- [x] 备份相机里的照片
- [ ] 带上保温杯和手冲咖啡
- [ ] 顺着西岸的步道走到松林尽头

## 拍摄笔记

日出前后光线变化很快，用 \`A\` 档比较从容。

| 时间 | 光圈 | 快门 | 备注 |
| --- | --- | --- | --- |
| 05:42 | f/8 | 1/15 | 三脚架，薄雾最好 |
| 06:10 | f/5.6 | 1/250 | 逆光，小船剪影 |
`, 3600_000 * 2)
put('旅行手记/周末露营.md', `# 周末露营\n\n周六早上七点在北岸集合。 #旅行\n\n- [x] 帐篷\n- [ ] 头灯充电\n- [ ] 早餐食材\n\n回程走湖东的旧路，路过的那家面馆还想再去一次。\n`, DAY + 3600_000)
put('旅行手记/京都散步地图.md', `# 京都散步地图\n\n从出町柳出发，沿着鸭川一路向南。上午人少，适合慢慢走。 #旅行\n\n1. 下鸭神社\n2. 鸭川三角洲\n3. 惠文社一乘寺店\n`, DAY * 4)
put('工作/季度回顾.md', `# 季度回顾\n\n这个季度最重要的变化，是把发布周期从两周缩短到三天。 #产品\n\n## 做得好的\n\n- 每次改动都更小\n- 出问题能马上退回\n`, DAY * 2)
put('工作/会议/设计评审.md', `# 设计评审\n\n工具栏减到四个按钮，其余收进菜单。 #产品 #设计\n\n- [ ] 补充深色模式截图\n- [x] 统一圆角\n`, DAY * 5)
put('读书/置身事内.md', `# 置身事内\n\n地方政府不只是提供服务的机构，也是经济活动的参与者。 #阅读\n\n> 理解政府，要先理解它的约束。\n`, DAY * 12)
put('读书/写作这门手艺.md', `# 写作这门手艺\n\n先把话说清楚，再考虑说得好听。 #阅读 #写作\n`, DAY * 48)
for (const [folder, name, text] of WELCOME.slice(1)) put(`${folder ? folder + '/' : ''}${name}.md`, text, DAY * 6)
files.set('/Users/me/下载/课程讲义.md', { text: '# 第一讲\r\n\r\n极限的定义。\r\n'.replaceAll('\r\n', '\n'), time: now, format: { ...LF, eol: '\r\n' } })
state = { open: ['旅行手记'], stars: ['旅行手记/湖畔的清晨.md'] }
