import type { EditorState, Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Component } from 'svelte'
import { createSetup, type EditorOptions } from '../editor/setup'
import {
  call, frame, kindOf, listen, mobile, reason,
  type AppError, type Delta, type FileDoc, type Folder, type Format, type Note, type SyncInfo,
} from './api'
import { EXPORT, type ExportOptions } from './themes'
import { frontMatter } from './markdown'
import { base, debounce, minimalChange, parent, pathKey, readBase64, samePath, stem } from './util'
import { WELCOME } from './welcome'

export type Mode = 'edit' | 'split' | 'read'
export type View = { kind: 'all' | 'recent' | 'star' } | { kind: 'tag'; value: string } | { kind: 'folder'; root: string; value: string }
export type Sheet = 'settings' | 'history' | 'conflicts' | 'export' | null
/** 窄窗口和手机上一次只显示一栏 */
export type Pane = 'side' | 'list' | 'doc'

export interface Settings {
  theme: 'auto' | 'light' | 'dark'; accent: string; font: 'sans' | 'serif' | 'mono'
  size: number; leading: number; width: number
  live: boolean; typewriter: boolean; dim: boolean; spell: boolean; blink: boolean
  autosave: boolean; remoteImages: boolean; syncAuto: boolean; sort: 'modified' | 'title'
  export: ExportOptions
}
export const DEFAULTS: Settings = {
  theme: 'auto', accent: 'blue', font: 'sans', size: 16, leading: 1.75, width: 720,
  live: true, typewriter: false, dim: false, spell: false, blink: false,
  autosave: false, remoteImages: false, syncAuto: true, sort: 'modified',
  export: EXPORT,
}

export interface MenuItem {
  label: string; icon?: Component; keys?: string; run?: () => void
  danger?: boolean; disabled?: boolean; checked?: boolean; items?: Menu
}
export type Menu = (MenuItem | '-')[]
export interface Ask {
  title: string; body?: string; input?: string; placeholder?: string; ok: string; danger?: boolean; extra?: string
  done: (answer: string | null | false) => void
}

let ids = 0
const FORMAT: Format = { encoding: 'UTF-8', bom: false, eol: '\n' }

export class Doc {
  readonly id = ++ids
  path = $state<string | null>(null)
  untitled = $state('未命名')
  /** 每次修改加一，界面据此更新，避免每敲一个字就复制整篇正文 */
  rev = $state(0)
  dirty = $state(false)
  banner = $state<'changed' | 'missing' | null>(null)
  readonly = $state(false)
  format: Format = $state.raw(FORMAT)
  hash: string | null = null
  state!: EditorState
  saved!: Text
  scroll = 0
  readScroll = 0
  /** 新建后还没起名，跟随一级标题自动命名 */
  autoName = false
  /** 自己写过的版本，用来识别迟到的文件监听事件 */
  own = new Set<string>()
  saving: Promise<boolean> | null = null
  #cache = { rev: -1, text: '' }

  get name() { return this.path ? stem(this.path) : this.untitled }
  get text() {
    if (this.#cache.rev !== this.rev) this.#cache = { rev: this.rev, text: this.state.doc.toString() }
    return this.#cache.text
  }
  get draftId() { return this.path ?? `untitled:${this.untitled}` }
}

class App {
  ready = $state(false)
  version = $state('')
  settings = $state<Settings>({ ...DEFAULTS })
  /** 侧栏里的顶层文件夹。默认笔记库在最前，其余是打开的项目 */
  roots = $state.raw<Folder[]>([])
  missing = $state<string | null>(null)
  /** 不在任何文件夹内的文稿信息，供「最近打开」和星标使用 */
  loose = $state.raw<Map<string, Note>>(new Map())
  /** 这次运行里新建的空文件夹。项目里的空文件夹平时不显示，刚建的要看得见 */
  fresh = $state.raw<Set<string>>(new Set())
  recents = $state.raw<string[]>([])
  stars = $state.raw<Set<string>>(new Set())
  view = $state.raw<View>({ kind: 'all' })
  docs = $state.raw<Doc[]>([])
  active = $state.raw<Doc | null>(null)
  mode = $state<Mode>('edit')
  sidebar = $state(true)
  list = $state(true)
  pane = $state<Pane>('doc')
  narrow = $state(false)
  outline = $state(false)
  zen = $state(false)
  open = $state<string[]>([])
  palette = $state(false)
  sheet = $state<Sheet>(null)
  settingsTab = $state('look')
  menu = $state.raw<{ x: number; y: number; items: Menu; anchor?: 'right' } | null>(null)
  ask = $state.raw<Ask | null>(null)
  toast = $state.raw<{ text: string; action?: string; run?: () => void; bad?: boolean } | null>(null)
  sync = $state.raw<SyncInfo | null>(null)
  syncing = $state(false)
  syncError = $state.raw<AppError | null>(null)
  dark = $state(false)
  selected = $state(0)
  cursorLine = $state(1)

  editor: EditorView | null = null
  /** 阅读视图提供的跳转 */
  readerJump: ((line: number) => void) | null = null
  #toast: ReturnType<typeof setTimeout> | undefined

  readonly setup = createSetup({
    path: () => this.active?.path ?? null,
    remoteImages: () => this.settings.remoteImages,
    openLink: (href) => void this.openLink(href),
    changed: (state) => this.#changed(state),
    selected: () => this.#selected(),
    files: (files) => void this.insertFiles(files),
  })

  /** 默认笔记库。同步和「新建」默认针对它 */
  readonly library = $derived(this.roots.find((r) => r.main) ?? null)
  /** 文件夹可能互相嵌套，同一篇只算一次 */
  readonly #index = $derived.by(() => {
    const m = new Map<string, Note>()
    for (const r of this.roots) for (const n of r.notes) if (!m.has(pathKey(n.path))) m.set(pathKey(n.path), n)
    return m
  })
  readonly notes = $derived([...this.#index.values()])

  readonly shown = $derived.by(() => {
    const v = this.view
    if (v.kind === 'recent') return this.recents.map((p) => this.known(p)).filter((n) => !!n)
    let list = this.notes
    if (v.kind === 'star') list = [...list, ...this.loose.values()].filter((n) => this.stars.has(pathKey(n.path)))
    else if (v.kind === 'folder') list = (this.rootOf(v.root)?.notes ?? []).filter((n) => !v.value || n.rel.startsWith(v.value + '/'))
    else if (v.kind === 'tag') list = list.filter((n) => n.tags.includes(v.value))
    return this.settings.sort === 'title'
      ? list.toSorted((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }))
      : list.toSorted((a, b) => b.modified - a.modified)
  })

  readonly tags = $derived.by(() => {
    const m = new Map<string, number>()
    for (const n of this.notes) for (const t of n.tags) m.set(t, (m.get(t) ?? 0) + 1)
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
  })

  get options(): EditorOptions {
    const { live, typewriter, dim, spell, blink } = this.settings
    return { live, typewriter, dim, spell, blink }
  }
  get activeNote() { return this.active?.path ? this.noteOf(this.active.path) : undefined }
  noteOf(path: string) { return this.#index.get(pathKey(path)) }
  rootOf(root: string) { return this.roots.find((r) => samePath(r.root, root)) }
  /** 包括单独打开的文件。内容还没读到时先用文件名顶上 */
  known(path: string): Note | undefined {
    const n = this.noteOf(path) ?? this.loose.get(pathKey(path))
    if (n || !this.docs.some((d) => samePath(d.path, path))) return n
    return { root: '', rel: base(path), path, title: stem(path), excerpt: '', image: null, tags: [], modified: Date.now() }
  }
  starred(note: Note) { return this.stars.has(pathKey(note.path)) }
  inLibrary(doc: Doc) { return !!doc.path && !!this.noteOf(doc.path) }
  autosaves(doc: Doc) { return !!doc.path && !doc.readonly && !doc.banner && (this.settings.autosave || this.inLibrary(doc)) }

  // ---- 启动与会话 ----

  async start() {
    // 文件夹在后台读取，很小的几乎立刻就读完，必须先登记再启动，否则会错过结果
    await Promise.all([
      listen('library', (d) => this.#delta(d)),
      listen('folder', ({ folder, reveal }) => {
        this.#put(folder)
        if (folder.missing && reveal) this.fail({ message: folder.missing })
        else if (reveal) this.#reveal(folder.root)
      }),
      listen('disk', (l) => l.forEach((c) => void this.#disk(c.path, c.hash))),
      listen('open-files', (paths) => void this.openAll(paths)),
      listen('drop-images', (l) => void this.insertImages(l.map((i) => ({ ...i, alt: i.name })))),
    ])
    const b = await call('boot')
    const s = (b.state ?? {}) as Partial<Record<string, any>>
    Object.assign(this.settings, s.settings, { export: { ...EXPORT, ...s.settings?.export } })
    this.version = b.version
    this.mode = s.mode ?? 'edit'
    this.sidebar = s.sidebar ?? true
    this.list = s.list ?? true
    this.outline = s.outline ?? false
    this.recents = s.recents ?? b.recents
    this.missing = b.missing
    if (b.library) this.#put(b.library)
    for (const root of b.folders) if (!this.rootOf(root)) this.#put({ root, name: base(root) || root, main: false, missing: null, notes: [], folders: [], loading: true })
    // 1.0 只有一个笔记库，展开状态和星标记的是相对路径
    const main = b.library?.root
    const open = (s.open as string[]) ?? []
    this.open = open.map((k) => (k.includes('|') || !main ? k : this.keyOf(main, k)))
    if (main && !open.some((k) => k.includes('|'))) this.open.unshift(this.keyOf(main))
    this.stars = new Set(((s.stars as string[]) ?? []).map((p) => pathKey(/^([/\\]|[a-z]:)/i.test(p) || !main ? p : this.join(main, p))))
    if (b.reveal) this.#reveal(b.reveal)

    // 双击文件启动时先显示那一篇，其余标签随后恢复
    if (b.open.length) await this.openAll(b.open)
    else {
      for (const p of (s.tabs as string[]) ?? []) await this.openPath(p, { tab: true, quiet: true })
      const last = this.docs.find((d) => samePath(d.path, s.active))
      if (last) this.activate(last)
    }
    for (const d of b.drafts) await this.#recover(d)
    // 上次特意关掉了所有文稿，就不再自作主张打开一篇
    if (!this.active && this.library && !s.tabs && this.shown[0]) await this.openPath(this.shown[0].path, { quiet: true })
    this.pane = b.open.length || (!mobile && !this.narrow) ? 'doc' : 'list'
    this.ready = true
    void this.#peek()
    void this.refreshSync().then(() => this.settings.syncAuto && setTimeout(() => void this.syncNow(true), 2500))
    setInterval(() => this.settings.syncAuto && void this.syncNow(true), 5 * 60_000)
  }

  async #recover(d: { id: string; path: string | null; text: string; format: Format; hash: string | null }) {
    let doc = d.path ? await this.openPath(d.path, { tab: true, quiet: true }) : null
    if (doc && doc.text === d.text) return void call('drop_draft', { id: d.id })
    if (!doc) {
      doc = this.#create(d.text, d.format)
      doc.untitled = d.path ? stem(d.path) : d.id.replace(/^untitled:/, '')
      doc.saved = doc.state.toText('')
      this.#add(doc, true)
    } else {
      if (doc.hash !== d.hash) doc.banner = 'changed'
      this.#replaceText(doc, d.text)
    }
    doc.dirty = true
  }

  readonly persist = debounce(400, () => void this.saveState())
  saveState() {
    return call('save_state', {
      state: {
        settings: $state.snapshot(this.settings), mode: this.mode, sidebar: this.sidebar, list: this.list,
        outline: this.outline, open: $state.snapshot(this.open), recents: this.recents, stars: [...this.stars],
        tabs: this.docs.map((d) => d.path).filter(Boolean), active: this.active?.path ?? null,
      },
    }).catch(() => {})
  }

  /** 关闭窗口不打断：能自动保存的写入文件，其余存成草稿，下次打开原样恢复 */
  async quit() {
    for (const d of this.docs) if (d.dirty) await (this.autosaves(d) ? this.save(d) : this.#draft(d))
    await this.saveState()
  }

  // ---- 笔记库 ----

  keyOf(root: string, rel = '') { return `${pathKey(root)}|${rel}` }
  join(root: string, rel: string) {
    const sep = root.includes('\\') ? '\\' : '/'
    return [root.replace(/[\\/]$/, ''), ...rel.split('/').filter(Boolean)].join(sep)
  }

  #put(f: Folder) {
    const old = this.roots.findIndex((r) => samePath(r.root, f.root))
    if (f.main) {
      this.roots = [f, ...this.roots.filter((r, i) => !r.main && i !== old)]
      this.missing = null
    } else this.roots = old < 0 ? [...this.roots, f] : this.roots.toSpliced(old, 1, f)
  }

  /** 在侧栏里展开并选中一个顶层文件夹 */
  #reveal(root: string) {
    const key = this.keyOf(root)
    if (!this.open.includes(key)) this.open.push(key)
    this.sidebar = true
    this.view = { kind: 'folder', root, value: '' }
    this.pane = 'list'
    this.persist()
  }

  async openFolder() {
    await this.try(async () => {
      const f = await call('open_folder')
      if (!f) return
      this.#put(f)
      this.#reveal(f.root)
      const n = f.notes.length
      this.say(n ? `「${f.name}」里有 ${n} 篇 Markdown` : `「${f.name}」里还没有 Markdown 文件`)
    })
  }

  /** 只从侧栏移除，磁盘上的文件不动 */
  async closeFolder(root: string) {
    const f = this.rootOf(root)
    if (!f || f.main) return
    await this.try(async () => {
      await this.flush()
      for (const d of [...this.docs]) if (d.path && !d.dirty && samePath(this.noteOf(d.path)?.root ?? null, root)) this.#drop(d)
      await call('close_folder', { root })
      this.roots = this.roots.filter((r) => r !== f)
      if (this.view.kind === 'folder' && samePath(this.view.root, root)) this.view = { kind: 'all' }
      this.persist()
      this.say(`已从侧栏移除「${f.name}」，文件还在原处`)
    })
  }

  /** 读取文件夹之外那些文稿的标题和摘要 */
  async #peek(paths = [...new Set([...this.recents, ...this.stars])].filter((p) => !this.noteOf(p))) {
    if (!paths.length) return
    const list = await call('peek', { paths }).catch(() => [])
    const m = new Map(this.loose)
    for (const n of list) m.set(pathKey(n.path), n)
    this.loose = m
  }

  forget(path: string) {
    this.recents = this.recents.filter((p) => !samePath(p, path))
    this.persist()
  }

  async chooseLibrary() {
    await this.flush()
    await this.try(async () => {
      const l = await call('choose_library')
      if (l) await this.#enter(l)
    })
  }

  async defaultLibrary() {
    await this.try(async () => {
      const l = await call('default_library')
      if (l.notes.length) return this.#enter(l)
      this.#put(l)
      this.sidebar = this.list = true
      this.open = [this.keyOf(l.root)]
      const made = new Set(l.folders)
      let first = ''
      for (const [folder, name, text] of WELCOME) {
        if (folder && !made.has(folder)) await call('create_folder', { root: l.root, parent: '', name: folder })
        made.add(folder)
        first = await call('create_note', { root: l.root, folder, name, text })
      }
      await this.openPath(first)
      if (this.narrow) this.pane = 'list'
    })
  }

  async #enter(l: Folder) {
    this.#put(l)
    this.view = { kind: 'all' }
    this.sidebar = this.list = true
    const key = this.keyOf(l.root)
    if (!this.open.includes(key)) this.open.push(key)
    const newest = l.notes.toSorted((a, b) => b.modified - a.modified)[0]
    if (newest) await this.openPath(newest.path)
    if (this.narrow) this.pane = 'list'
    this.persist()
    await this.refreshSync()
  }

  #delta(d: Delta) {
    const r = this.rootOf(d.root)
    if (!r) return
    const gone = new Set([...d.remove, ...d.upsert.map((n) => n.rel)])
    this.#put({ ...r, notes: [...r.notes.filter((n) => !gone.has(n.rel)), ...d.upsert], folders: d.folders })
    const v = this.view
    if (v.kind === 'folder' && v.value && samePath(v.root, d.root) && !d.folders.includes(v.value)) this.view = { kind: 'all' }
    if (r.main) this.#idleSync()
  }

  select(view: View) {
    this.view = view
    this.list = true
    this.pane = 'list'
  }

  star(note: Note) {
    const s = new Set(this.stars)
    const key = pathKey(note.path)
    if (!s.delete(key)) s.add(key)
    this.stars = s
    this.persist()
  }

  async create(where?: { root: string; folder: string }, text = '# ', name = '未命名笔记') {
    const v = this.view
    const usable = this.library ?? this.roots.find((r) => !r.missing && !r.loading)
    const at = where ?? (v.kind === 'folder' && !this.rootOf(v.root)?.missing ? { root: v.root, folder: v.value } : usable && { root: usable.root, folder: '' })
    if (!at) return this.blank()
    await this.try(async () => {
      const path = await call('create_note', { ...at, name, text })
      if (v.kind === 'star' || v.kind === 'tag' || v.kind === 'recent') this.view = { kind: 'all' }
      const doc = await this.openPath(path)
      if (doc) doc.autoName = name === '未命名笔记'
      this.focusEnd()
    })
  }

  blank() {
    this.pane = 'doc'
    const doc = this.#create('', FORMAT)
    const used = new Set(this.docs.map((d) => d.untitled))
    for (let i = 1; used.has(doc.untitled); i++) doc.untitled = `未命名 ${i + 1}`
    this.#add(doc, true)
    this.focusEnd()
  }

  focusEnd() {
    if (this.mode === 'read') this.mode = 'edit'
    setTimeout(() => {
      const v = this.editor
      if (!v) return
      v.dispatch({ selection: { anchor: v.state.doc.length } })
      v.focus()
    }, 30)
  }

  async rename(path: string, name: string, numbered = false) {
    const to = await call('rename_note', { path, name, numbered })
    this.#moved(path, to)
    return to
  }

  #moved(from: string, to: string) {
    for (const d of this.docs) {
      if (samePath(d.path, from)) {
        void call('drop_draft', { id: d.draftId })
        d.path = to
      }
    }
    this.recents = this.recents.map((p) => (samePath(p, from) ? to : p))
    this.stars = new Set([...this.stars].map((p) => (p === pathKey(from) ? pathKey(to) : p)))
    if (this.loose.has(pathKey(from))) void this.#peek([to])
    this.persist()
  }

  async renameAsk(path: string) {
    const name = await this.prompt({ title: '重命名', input: stem(path), ok: '重命名' })
    if (name && name !== stem(path))
      await this.try(async () => {
        await this.flush()
        await this.rename(path, name)
      })
  }

  async move(path: string, root: string, folder: string) {
    const note = this.noteOf(path)
    if (note && samePath(note.root, root) && parent(note.rel) === folder) return
    await this.try(async () => {
      await this.flush()
      this.#moved(path, await call('move_note', { path, root, folder }))
      this.say(`已移到「${folder ? base(folder) : this.rootOf(root)?.name}」`)
    })
  }

  async remove(path: string) {
    await this.try(async () => {
      await this.flush()
      const list = this.shown
      const i = list.findIndex((n) => samePath(n.path, path))
      const next = list[i + 1] ?? list[i - 1]
      const doc = this.docs.find((d) => samePath(d.path, path))
      const current = doc === this.active
      if (doc) {
        doc.dirty = false
        this.#drop(doc)
      }
      await call('delete_note', { path })
      if (current && next && !this.active) await this.openPath(next.path)
      this.say(`「${stem(path)}」已移到回收站`)
    })
  }

  async newFolder(root = this.library?.root ?? this.roots[0]?.root, parentRel = '') {
    if (!root) return
    const name = await this.prompt({ title: '新建文件夹', placeholder: '文件夹名称', input: '', ok: '创建' })
    if (name)
      await this.try(async () => {
        const rel = await call('create_folder', { root, parent: parentRel, name })
        this.fresh = new Set([...this.fresh, this.keyOf(root, rel)])
        const key = this.keyOf(root, parentRel)
        if (!this.open.includes(key)) this.open.push(key)
        this.view = { kind: 'folder', root, value: rel }
      })
  }

  async renameFolder(root: string, rel: string) {
    const name = await this.prompt({ title: '重命名文件夹', input: base(rel), ok: '重命名' })
    if (!name || name === base(rel)) return
    await this.try(async () => {
      await this.flush()
      const inside = this.rootOf(root)?.notes.filter((n) => n.rel.startsWith(rel + '/')) ?? []
      const to = await call('rename_folder', { root, folder: rel, name })
      for (const n of inside) this.#moved(n.path, this.join(root, to + n.rel.slice(rel.length)))
      const under = (r: string) => r === rel || r.startsWith(rel + '/')
      this.open = this.open.map((k) => (k.startsWith(this.keyOf(root)) && under(k.slice(this.keyOf(root).length)) ? this.keyOf(root, to + k.slice(this.keyOf(root, rel).length)) : k))
      const v = this.view
      if (v.kind === 'folder' && samePath(v.root, root) && under(v.value)) this.view = { kind: 'folder', root, value: to + v.value.slice(rel.length) }
    })
  }

  async removeFolder(root: string, rel: string) {
    const n = this.rootOf(root)?.notes.filter((x) => x.rel.startsWith(rel + '/')).length
    const ok = await this.confirm({
      title: `删除「${base(rel)}」？`,
      body: n ? `其中的 ${n} 篇笔记会一起移到系统回收站。` : '文件夹会移到系统回收站。',
      ok: '删除', danger: true,
    })
    if (!ok) return
    await this.try(async () => {
      await this.flush()
      const dir = pathKey(this.join(root, rel)) + (root.includes('\\') ? '\\' : '/')
      for (const d of [...this.docs]) if (d.path && pathKey(d.path).startsWith(dir)) this.#drop(d)
      await call('delete_folder', { root, folder: rel })
    })
  }

  // ---- 文稿 ----

  #create(text: string, format: Format, readonly = false) {
    const doc = new Doc()
    doc.format = format
    doc.readonly = readonly
    // 光标从正文开始，不落在文首的属性里。编辑器内部把换行都算作一个字符
    const at = frontMatter(text)?.length ?? 0
    doc.state = this.setup.state(text, this.options, readonly, at < text.length ? text.slice(0, at).replace(/\r\n/g, '\n').length : 0)
    doc.saved = doc.state.doc
    return doc
  }

  #add(doc: Doc, tab: boolean) {
    const old = this.active
    // 在列表里浏览时复用当前标签，主动新开的才并排
    const reuse = !tab && old && !old.dirty && old.path && this.inLibrary(old)
    if (reuse) this.docs = this.docs.map((d) => (d === old ? doc : d))
    else {
      const i = old ? this.docs.indexOf(old) + 1 : this.docs.length
      this.docs = this.docs.toSpliced(i, 0, doc)
    }
    this.activate(doc)
  }

  activate(doc: Doc | null) {
    if (this.active && this.active !== doc) this.#leave(this.active)
    this.active = doc
    this.cursorLine = 1
    if (doc) this.pane = 'doc'
    else if (this.zen) void this.setZen(false)
    if (doc?.path) {
      this.recents = [doc.path, ...this.recents.filter((p) => !samePath(p, doc.path))].slice(0, 40)
      if (this.ready && !this.noteOf(doc.path)) void this.#peek([doc.path])
    }
    void frame.title(doc ? `${doc.name} — MarkdownXF` : 'MarkdownXF')
    this.persist()
  }

  #leave(doc: Doc) {
    if (doc.dirty && this.autosaves(doc)) void this.save(doc)
  }

  async openPath(path: string, o: { tab?: boolean; quiet?: boolean; line?: number } = {}): Promise<Doc | null> {
    const existing = this.docs.find((d) => samePath(d.path, path))
    if (existing) {
      this.activate(existing)
      if (o.line) this.jump(o.line)
      return existing
    }
    try {
      if (this.active?.dirty && this.autosaves(this.active)) await this.save(this.active)
      const f = await call('open_doc', { path })
      const doc = this.#create(f.text, f.format, f.readonly)
      doc.path = f.path
      doc.hash = f.hash
      this.#add(doc, !!o.tab)
      if (o.line) this.jump(o.line)
      return doc
    } catch (e) {
      this.recents = this.recents.filter((p) => !samePath(p, path))
      if (!o.quiet) this.fail(e)
      return null
    }
  }

  async openAll(paths: string[]) {
    for (const p of paths) await this.openPath(p, { tab: true })
    // 从资源管理器打开库外的单篇文稿时，只留正文
    if (paths.length && !this.roots.length) this.sidebar = false
  }

  async openFiles() {
    await this.try(async () => this.openAll(await call('choose_files')))
  }

  async openLink(href: string) {
    if (/^(https?|mailto):/i.test(href)) return void this.try(() => call('open_external', { url: href }))
    const doc = this.active
    if (!doc || href.startsWith('#')) return
    await this.try(async () => {
      if (!doc.path) return
      let target = href.replace(/#.*$/, '')
      try { target = decodeURIComponent(target) } catch { /* 保留原样 */ }
      await this.openPath(await call('resolve_link', { doc: doc.path, href: target }), { tab: true })
    })
  }

  jump(line: number) {
    setTimeout(() => {
      this.readerJump?.(line)
      const v = this.editor
      if (!v || this.mode === 'read') return
      const l = v.state.doc.line(Math.min(Math.max(line, 1), v.state.doc.lines))
      v.dispatch({ selection: { anchor: l.from } })
      const block = v.lineBlockAt(l.from)
      v.scrollDOM.scrollTo({ top: Math.max(0, block.top - 24), behavior: 'smooth' })
    }, 40)
  }

  cycle(step: number) {
    if (this.docs.length < 2 || !this.active) return
    const i = this.docs.indexOf(this.active)
    this.activate(this.docs[(i + step + this.docs.length) % this.docs.length]!)
  }

  async close(doc: Doc | null = this.active) {
    if (!doc) return void frame.close()
    if (doc.dirty && this.autosaves(doc)) await this.save(doc)
    if (doc.dirty && doc.text.trim()) {
      const a = await this.question({
        title: `要保存对「${doc.name}」的修改吗？`, body: '不保存的话，修改会丢失。', ok: '保存', extra: '不保存',
      })
      if (a === null) return
      if (a !== false && !(await this.save(doc))) return
      if (a === false) await call('drop_draft', { id: doc.draftId })
    }
    this.#drop(doc)
  }

  #drop(doc: Doc) {
    void call('drop_draft', { id: doc.draftId })
    const i = this.docs.indexOf(doc)
    this.docs = this.docs.filter((d) => d !== doc)
    if (this.active === doc) {
      this.active = null
      this.activate(this.docs[i] ?? this.docs[i - 1] ?? null)
    }
    this.persist()
  }

  // ---- 编辑与保存 ----

  #changed(state: EditorState) {
    const doc = this.active
    if (!doc) return
    doc.state = state
    doc.rev++
    doc.dirty = !state.doc.eq(doc.saved)
    if (this.autosaves(doc)) this.#autosave()
    else this.#autodraft()
  }

  #selected() {
    const v = this.editor
    if (!v) return
    const r = v.state.selection.main
    this.selected = r.to - r.from
    this.cursorLine = v.state.doc.lineAt(r.head).number
  }

  #autosave = debounce(700, () => {
    for (const d of this.docs) if (d.dirty && this.autosaves(d)) void this.save(d)
  })
  #autodraft = debounce(900, () => {
    for (const d of this.docs) if (d.dirty && !this.autosaves(d)) void this.#draft(d)
  })
  #draft(d: Doc) {
    return call('save_draft', { draft: { id: d.draftId, path: d.path, text: d.text, format: d.format, hash: d.hash } }).catch(() => {})
  }

  async flush() {
    for (const d of this.docs) if (d.dirty && this.autosaves(d)) await this.save(d)
  }

  async save(doc: Doc | null = this.active, force = false): Promise<boolean> {
    if (!doc) return false
    if (!doc.path) return this.saveAs(doc)
    if (doc.saving) {
      await doc.saving
      if (!doc.dirty) return true
    }
    doc.saving = this.#write(doc, force)
    const ok = await doc.saving
    doc.saving = null
    // 保存期间继续输入的内容
    if (ok && doc.dirty && this.autosaves(doc)) this.#autosave()
    return ok
  }

  async #write(doc: Doc, force: boolean) {
    const text = doc.state.doc
    try {
      const f = await call('save_doc', {
        path: doc.path!, text: doc.text, format: doc.format, expected: force || doc.banner === 'missing' ? null : doc.hash,
      })
      this.#written(doc, f, text)
      if (doc.autoName) await this.#nameFromTitle(doc)
      return true
    } catch (e) {
      if (kindOf(e) === 'conflict') doc.banner = 'changed'
      else this.fail(e)
      void this.#draft(doc)
      return false
    }
  }

  #written(doc: Doc, f: FileDoc, text: Text) {
    doc.hash = f.hash
    doc.own.add(f.hash)
    doc.saved = text
    doc.dirty = !doc.state.doc.eq(text)
    doc.banner = null
    if (!doc.dirty) void call('drop_draft', { id: doc.draftId })
    if (!this.noteOf(f.path)) void this.#peek([f.path])
  }

  async #nameFromTitle(doc: Doc) {
    // 等光标离开标题行再命名，不在输入途中改名
    if (doc === this.active && this.cursorLine === 1) return
    const title = /^#\s+(.+)$/m.exec(doc.text)?.[1]?.replace(/[*_`~#]/g, '').trim()
    if (!title) return
    doc.autoName = false
    try {
      await this.rename(doc.path!, title.slice(0, 60), true)
      void frame.title(`${doc.name} — MarkdownXF`)
    } catch { /* 保留原名即可 */ }
  }

  async saveAs(doc: Doc | null = this.active): Promise<boolean> {
    if (!doc) return false
    const text = doc.state.doc
    const title = /^#\s+(.+)$/m.exec(doc.text)?.[1]
    try {
      const f = await call('save_as', { name: doc.path ? doc.name : (title ?? doc.untitled), text: doc.text, format: doc.format })
      if (!f) return false
      void call('drop_draft', { id: doc.draftId })
      doc.path = f.path
      if (doc.readonly) {
        doc.readonly = false
        this.editor?.dispatch({ effects: this.setup.readonly(false) })
      }
      this.#written(doc, f, text)
      this.activate(doc)
      this.say('已保存')
      return true
    } catch (e) {
      this.fail(e)
      return false
    }
  }

  /** 磁盘上的文件变了。没有未保存修改就悄悄更新，否则交给用户选。 */
  async #disk(path: string, hash: string | null) {
    const doc = this.docs.find((d) => samePath(d.path, path))
    if (!doc || doc.saving || hash === doc.hash || (hash && doc.own.has(hash))) return
    if (!hash) {
      await new Promise((r) => setTimeout(r, 400)) // 有些程序保存时会先删后建
      if (!samePath(doc.path, path) || !this.docs.includes(doc)) return
      const f = await call('open_doc', { path }).catch(() => null)
      if (!f) {
        doc.banner = 'missing'
        return
      }
      if (f.hash === doc.hash) return
    }
    if (doc.dirty) doc.banner = 'changed'
    else await this.reload(doc)
  }

  async reload(doc: Doc) {
    if (!doc.path) return
    await this.try(async () => {
      const f = await call('open_doc', { path: doc.path! })
      doc.hash = f.hash
      doc.format = f.format
      doc.banner = null
      this.#replaceText(doc, f.text)
      doc.saved = doc.state.doc
      doc.dirty = false
      void call('drop_draft', { id: doc.draftId })
    })
  }

  #replaceText(doc: Doc, text: string) {
    const changes = minimalChange(doc.text, text)
    if (changes.from === changes.to && !changes.insert) return
    if (doc === this.active && this.editor) this.editor.dispatch({ changes, userEvent: 'reload' })
    else {
      doc.state = doc.state.update({ changes }).state
      doc.rev++
    }
  }

  /** 用历史版本或合并结果替换正文，可以撤销 */
  replace(doc: Doc, text: string) {
    this.#replaceText(doc, text)
    doc.dirty = !doc.state.doc.eq(doc.saved)
    if (this.autosaves(doc)) void this.save(doc)
  }

  exportAs(format: 'pdf' | 'html') {
    if (!this.active) return
    this.settings.export.format = format
    this.sheet = 'export'
  }

  // ---- 专注 ----

  /** 专注和全屏总是同进同退，从哪里退出都能回到原来的样子 */
  async setZen(on: boolean) {
    if (this.zen === on || (on && !this.active)) return
    this.zen = on
    this.menu = null
    await frame.fullscreen(on).catch(() => {})
    this.editor?.requestMeasure()
    if (this.mode !== 'read') this.editor?.focus()
  }

  // ---- 图片 ----

  async insertFiles(files: File[]) {
    const list = []
    for (const f of files) {
      const ext = f.type.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'png'
      list.push({ alt: /^image\.\w+$/.test(f.name) ? '' : stem(f.name), ext, data: await readBase64(f) })
    }
    await this.insertImages(list)
  }

  async insertImages(list: { alt: string; ext: string; data: string }[]) {
    const doc = this.active
    const v = this.editor
    if (!doc || !v || !list.length) return
    if (!doc.path) return this.say('先保存文稿，图片会存到它旁边的 assets 文件夹')
    await this.try(async () => {
      const parts: string[] = []
      for (const { alt, ext, data } of list)
        parts.push(`![${alt.replace(/[[\]]/g, '')}](${await call('save_image', { doc: doc.path!, ext, data })})`)
      if (this.active !== doc) return
      v.dispatch(v.state.replaceSelection(parts.join('\n\n')), { userEvent: 'input.paste', scrollIntoView: true })
    })
  }

  // ---- 同步 ----

  async refreshSync() {
    this.sync = this.library ? await call('sync_status').catch(() => null) : null
  }

  #idleSync = debounce(30_000, () => this.settings.syncAuto && void this.syncNow(true))

  async syncNow(quiet = false, allowMassDelete = false): Promise<void> {
    if (!this.sync || this.syncing) return
    if (quiet && !navigator.onLine) return
    this.syncing = true
    try {
      await this.flush()
      const r = await call('sync_now', { allowMassDelete })
      this.syncError = null
      if (r.conflicts) this.say(`${r.conflicts} 篇笔记两端都改了同一处`, '查看', () => (this.sheet = 'conflicts'))
      else if (!quiet) this.say(r.pulled + r.pushed + r.merged ? `已同步：上传 ${r.pushed}，下载 ${r.pulled + r.merged}` : '两端内容一致')
    } catch (e) {
      const err = { kind: kindOf(e), message: reason(e) }
      if (err.kind === 'mass_delete' && !quiet) {
        this.syncing = false
        if (await this.confirm({ title: '要继续同步吗？', body: err.message, ok: '继续同步', danger: true })) return this.syncNow(false, true)
      }
      if (err.kind !== 'busy') this.syncError = err
      if (!quiet) this.fail(e)
    } finally {
      this.syncing = false
      await this.refreshSync()
    }
  }

  // ---- 反馈 ----

  say(text: string, action?: string, run?: () => void, bad = false) {
    clearTimeout(this.#toast)
    this.toast = { text, action, run, bad }
    this.#toast = setTimeout(() => (this.toast = null), action || bad ? 6000 : 2400)
  }
  fail(e: unknown) { this.say(reason(e), undefined, undefined, true) }
  async try(run: () => Promise<unknown>) {
    try { await run() } catch (e) { this.fail(e) }
  }

  question(a: Omit<Ask, 'done'>) {
    return new Promise<string | null | false>((ok) => {
      this.ask = { ...a, done: (v) => ((this.ask = null), ok(v)) }
    })
  }
  async prompt(a: Omit<Ask, 'done'>) {
    const v = await this.question(a)
    return v ? v.trim() : null
  }
  async confirm(a: Omit<Ask, 'done' | 'input'>) { return (await this.question(a)) === '' }

  /** 导出时的标题：文首属性里的 title，其次一级标题，最后是文件名 */
  titleOf(doc: Doc) {
    const fm = frontMatter(doc.text)
    const named = fm && /^title:[ \t]*(.+)$/im.exec(fm.raw)?.[1]?.trim().replace(/^["']|["']$/g, '')
    return named || /^#\s+(.+)$/m.exec(fm ? doc.text.slice(fm.length) : doc.text)?.[1]?.trim() || doc.name
  }
}

export const app = new App()
