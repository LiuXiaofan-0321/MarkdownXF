import Copy from '@lucide/svelte/icons/copy'
import ExternalLink from '@lucide/svelte/icons/external-link'
import EyeOff from '@lucide/svelte/icons/eye-off'
import FilePlus from '@lucide/svelte/icons/file-plus'
import FolderInput from '@lucide/svelte/icons/folder-input'
import FolderOpen from '@lucide/svelte/icons/folder-open'
import FolderPlus from '@lucide/svelte/icons/folder-plus'
import NotebookText from '@lucide/svelte/icons/notebook-text'
import Pencil from '@lucide/svelte/icons/pencil'
import Star from '@lucide/svelte/icons/star'
import Trash from '@lucide/svelte/icons/trash-2'
import { call, mobile, type Folder, type Note } from './api'
import { app, type Menu } from './app.svelte'
import { parent, samePath, stem } from './util'

const show = (path: string): Menu =>
  mobile ? [] : [{ label: '在资源管理器中显示', icon: FolderOpen, run: () => void app.try(() => call('reveal', { path })) }]

/** 可以移到任何一个打开的文件夹，当前所在的排在最前 */
const targets = (n: Note): Menu =>
  [...app.roots]
    .filter((r) => !r.missing)
    .sort((a, b) => Number(samePath(b.root, n.root)) - Number(samePath(a.root, n.root)))
    .flatMap((r, i): Menu => [
      ...(i ? (['-'] as Menu) : []),
      ...['', ...r.folders].map((f) => ({
        label: f || r.name, checked: samePath(r.root, n.root) && parent(n.rel) === f, run: () => void app.move(n.path, r.root, f),
      })),
    ])

export function noteMenu(n: Note): Menu {
  const inside = !!app.noteOf(n.path)
  const recent = app.recents.some((p) => samePath(p, n.path))
  return [
    { label: '在新标签页打开', icon: ExternalLink, run: () => void app.openPath(n.path, { tab: true }) },
    { label: app.starred(n) ? '取消星标' : '加星标', icon: Star, run: () => app.star(n) },
    '-',
    ...(inside
      ? ([
          { label: '重命名', icon: Pencil, keys: 'F2', run: () => void app.renameAsk(n.path) },
          { label: '制作副本', icon: Copy, run: () => void app.try(async () => app.create({ root: n.root, folder: parent(n.rel) }, (await call('open_doc', { path: n.path })).text, `${stem(n.path)} 副本`)) },
          { label: '移到', icon: FolderInput, items: targets(n) },
        ] as Menu)
      : []),
    ...show(n.path),
    ...(recent && app.view.kind === 'recent' ? ([{ label: '从最近打开中移除', icon: EyeOff, run: () => app.forget(n.path) }] as Menu) : []),
    ...(inside ? (['-', { label: '删除', icon: Trash, keys: 'Del', danger: true, run: () => void app.remove(n.path) }] as Menu) : []),
  ]
}

const add = (root: string, folder: string): Menu => [
  { label: '在这里新建笔记', icon: FilePlus, run: () => void app.create({ root, folder }) },
  { label: '新建子文件夹', icon: FolderPlus, run: () => void app.newFolder(root, folder) },
]
export const folderMenu = (root: string, rel: string): Menu => [
  ...add(root, rel),
  '-',
  { label: '重命名', icon: Pencil, run: () => void app.renameFolder(root, rel) },
  ...show(app.join(root, rel)),
  '-',
  { label: '删除', icon: Trash, danger: true, run: () => void app.removeFolder(root, rel) },
]
export const rootMenu = (f: Folder): Menu => [
  ...(f.missing || f.loading ? [] : ([...add(f.root, ''), '-', ...show(f.root)] as Menu)),
  f.main
    ? { label: '更换默认笔记库…', icon: NotebookText, run: () => void app.chooseLibrary() }
    : { label: '从侧栏移除', icon: EyeOff, run: () => void app.closeFolder(f.root) },
]
