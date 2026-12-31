import { invoke } from '@tauri-apps/api/core'
import { listen as tauriListen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

export interface Format { encoding: string; bom: boolean; eol: string }
export interface FileDoc { path: string; text: string; format: Format; hash: string; modified: number; readonly: boolean }
export interface Note {
  /** 所在顶层文件夹，单独打开的文件为空 */
  root: string
  rel: string; path: string; title: string; excerpt: string
  image: string | null; tags: string[]; modified: number
}
export interface Folder { root: string; name: string; main: boolean; missing: string | null; notes: Note[]; folders: string[]; loading?: boolean }
export interface Paper {
  width: number; height: number; margin: [number, number, number, number]
  /** iOS 由原生代码画页面底色、页眉和页码 */
  ink: { background: string; color: string; title: string; numbers: boolean }
}
export interface Delta { root: string; upsert: Note[]; remove: string[]; folders: string[] }
export interface Hit { root: string; path: string; rel: string; title: string; snippet: string; line: number; count: number }
export interface Version { id: string; time: number; size: number }
export interface Draft { id: string; path: string | null; text: string; format: Format; hash: string | null; time?: number }
export interface SyncInfo {
  repo: string; branch: string; private: boolean; lastSync: number; pending: number; conflicts: string[]
}
export interface SyncReport { pulled: number; pushed: number; merged: number; conflicts: number }
export interface Boot {
  state: Record<string, unknown> | null; library: Folder | null; missing: string | null; folders: string[]; reveal: string | null
  open: string[]; recents: string[]; drafts: Draft[]; version: string
}
export interface AppError { kind: string; message: string }

interface Commands {
  boot: [undefined, Boot]
  save_state: [{ state: unknown }, void]
  choose_library: [undefined, Folder | null]
  default_library: [undefined, Folder]
  open_folder: [undefined, Folder | null]
  close_folder: [{ root: string }, void]
  rescan: [undefined, void]
  peek: [{ paths: string[] }, Note[]]
  choose_files: [undefined, string[]]
  open_doc: [{ path: string }, FileDoc]
  resolve_link: [{ doc: string; href: string }, string]
  save_doc: [{ path: string; text: string; format: Format; expected: string | null }, FileDoc]
  save_as: [{ name: string; text: string; format: Format }, FileDoc | null]
  export_doc: [{ name: string; html: string; paper: Paper | null }, string | null]
  show_export: [{ open: boolean }, void]
  create_note: [{ root: string; folder: string; name: string; text: string }, string]
  rename_note: [{ path: string; name: string; numbered: boolean }, string]
  move_note: [{ path: string; root: string; folder: string }, string]
  delete_note: [{ path: string }, void]
  create_folder: [{ root: string; parent: string; name: string }, string]
  rename_folder: [{ root: string; folder: string; name: string }, string]
  delete_folder: [{ root: string; folder: string }, void]
  search: [{ query: string }, Hit[]]
  read_image: [{ doc: string; src: string }, ArrayBuffer]
  save_image: [{ doc: string; ext: string; data: string }, string]
  open_external: [{ url: string }, void]
  reveal: [{ path: string }, void]
  versions: [{ path: string }, Version[]]
  read_version: [{ path: string; id: string }, string]
  save_draft: [{ draft: Draft }, void]
  drop_draft: [{ id: string }, void]
  sync_status: [undefined, SyncInfo | null]
  sync_bind: [{ repo: string; branch: string; token: string }, SyncInfo]
  sync_unbind: [undefined, void]
  sync_now: [{ allowMassDelete: boolean }, SyncReport]
  sync_versions: [{ rel: string }, { local: string; remote: string }]
  sync_resolve: [{ rel: string; choice: string; text: string | null }, void]
}

interface Events {
  library: Delta
  folder: { folder: Folder; reveal: boolean }
  disk: { path: string; hash: string | null }[]
  'open-files': string[]
  'drop-images': { name: string; ext: string; data: string }[]
}

// 演示后端只在浏览器预览和界面测试中使用，正式构建会被剔除
const demo =
  import.meta.env.MODE === 'demo' || (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window))
    ? await import('../demo/backend')
    : null

export function call<K extends keyof Commands>(
  name: K,
  ...args: Commands[K][0] extends undefined ? [] : [Commands[K][0]]
): Promise<Commands[K][1]> {
  return demo ? (demo.call(name, args[0]) as Promise<Commands[K][1]>) : invoke(name, args[0])
}

/** 登记完成后才返回，之后发出的事件不会漏掉 */
export async function listen<K extends keyof Events>(name: K, run: (payload: Events[K]) => void) {
  if (demo) demo.listen(name, run as (p: unknown) => void)
  else await tauriListen<Events[K]>(name, (e) => run(e.payload))
}

/** iPhone 和 iPad。iPadOS 的浏览器标识和 Mac 一样，靠触点数区分 */
export const mobile = /iPhone|iPad|Android/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1)
const win = demo || mobile ? null : getCurrentWindow()
export const native = !!win
export const frame = {
  minimize: () => win?.minimize(),
  toggleMaximize: () => win?.toggleMaximize(),
  close: () => win?.close(),
  show: async () => {
    await win?.show()
    await win?.setFocus()
  },
  title: (t: string) => (win ? win.setTitle(t) : (document.title = t)),
  theme: (t: 'light' | 'dark' | null) => win?.setTheme(t),
  /** 明确指定进入或退出，不做「切换」，避免和界面状态错位 */
  async fullscreen(on: boolean) {
    if (!win || (await win.isFullscreen()) === on) return
    await win.setFullscreen(on)
    await win.setFocus()
  },
  onMaximize(run: (max: boolean) => void) {
    const check = () => void win?.isMaximized().then(run)
    check()
    window.addEventListener('resize', check)
  },
  onClose(run: () => Promise<void>) {
    void win?.onCloseRequested(async (e) => {
      e.preventDefault()
      await run()
      await win.destroy()
    })
  },
  /** 用系统快捷键等方式退出全屏时，界面也要跟着恢复 */
  onLeaveFullscreen(run: () => void) {
    let was = false
    window.addEventListener('resize', () => {
      void win?.isFullscreen().then((on) => {
        if (was && !on) run()
        was = on
      })
    })
  },
}

export const reason = (e: unknown) => (e as AppError)?.message ?? String(e)
export const kindOf = (e: unknown) => (e as AppError)?.kind ?? ''
