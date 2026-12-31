<script lang="ts">
  import BookOpen from '@lucide/svelte/icons/book-open'
  import Columns from '@lucide/svelte/icons/columns-2'
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import Copy from '@lucide/svelte/icons/copy'
  import Ellipsis from '@lucide/svelte/icons/ellipsis'
  import FileCode from '@lucide/svelte/icons/file-code'
  import FileDown from '@lucide/svelte/icons/file-down'
  import FileText from '@lucide/svelte/icons/file-text'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import History from '@lucide/svelte/icons/history'
  import List from '@lucide/svelte/icons/table-of-contents'
  import Maximize from '@lucide/svelte/icons/maximize-2'
  import PanelLeft from '@lucide/svelte/icons/panel-left'
  import Pencil from '@lucide/svelte/icons/pencil'
  import PenLine from '@lucide/svelte/icons/pen-line'
  import Save from '@lucide/svelte/icons/save'
  import Search from '@lucide/svelte/icons/search'
  import Share from '@lucide/svelte/icons/share'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import Star from '@lucide/svelte/icons/star'
  import Trash from '@lucide/svelte/icons/trash-2'
  import X from '@lucide/svelte/icons/x'
  import { openSearchPanel } from '@codemirror/search'
  import { call, mobile, native } from '../lib/api'
  import { app, type Menu, type Mode } from '../lib/app.svelte'
  import { copyRich } from '../lib/export'

  let { narrow }: { narrow: boolean } = $props()
  const doc = $derived(app.active)
  const modes: { id: Mode; label: string; keys: string; icon: typeof PenLine }[] = [
    { id: 'edit', label: '编辑', keys: 'Ctrl+E 切换', icon: PenLine },
    { id: 'split', label: '分栏', keys: 'Ctrl+Shift+E', icon: Columns },
    { id: 'read', label: '阅读', keys: 'Ctrl+E 切换', icon: BookOpen },
  ]
  const visible = $derived(narrow ? modes.filter((m) => m.id !== 'split') : modes)
  const index = $derived(Math.max(0, visible.findIndex((m) => m.id === app.mode)))

  function drop(e: MouseEvent, items: Menu) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    app.menu = { x: r.right, y: r.bottom + 8, anchor: 'right', items }
  }
  const share = (e: MouseEvent) => doc && drop(e, [
    { label: '拷贝为富文本', icon: Copy, run: () => void app.try(() => copyRich(doc)) },
    { label: '拷贝 Markdown', run: () => void navigator.clipboard.writeText(doc.text).then(() => app.say('已拷贝')) },
    '-',
    { label: '导出 PDF…', icon: FileDown, keys: 'Ctrl P', run: () => app.exportAs('pdf') },
    { label: '导出 HTML…', icon: FileCode, run: () => app.exportAs('html') },
  ])
  const more = (e: MouseEvent) => {
    const path = doc?.path
    drop(e, [
      { label: '文内查找与替换', icon: Search, keys: 'Ctrl F', disabled: !doc, run: () => { if (app.mode === 'read') app.mode = 'edit'; setTimeout(() => app.editor && openSearchPanel(app.editor), 40) } },
      { label: '专注模式', icon: Maximize, keys: 'F11', disabled: !doc, run: () => void app.setZen(true) },
      { label: '显示 Markdown 源码', checked: !app.settings.live, keys: 'Ctrl /', run: () => (app.settings.live = !app.settings.live) },
      '-',
      { label: '打开文件…', icon: FileText, keys: 'Ctrl O', run: () => void app.openFiles() },
      { label: '打开文件夹…', icon: FolderOpen, keys: 'Ctrl Shift K', run: () => void app.openFolder() },
      { label: '保存', icon: Save, keys: 'Ctrl S', disabled: !doc, run: () => void app.save() },
      { label: '另存为…', keys: 'Ctrl Shift S', disabled: !doc, run: () => void app.saveAs() },
      '-',
      { label: '版本历史', icon: History, disabled: !path, run: () => (app.sheet = 'history') },
      { label: '重命名', icon: Pencil, disabled: !path, run: () => path && void app.renameAsk(path) },
      ...(mobile ? [] : ([{ label: '在资源管理器中显示', icon: FolderOpen, disabled: !path, run: () => path && void app.try(() => call('reveal', { path })) }] as Menu)),
      '-',
      { label: '关闭文稿', icon: X, keys: 'Ctrl W', disabled: !doc, run: () => void app.close() },
      ...(app.activeNote ? ([{ label: '删除', icon: Trash, danger: true, run: () => path && void app.remove(path) }] as Menu) : []),
    ])
  }
</script>

<header class="bar" class:native class:narrow data-tauri-drag-region>
  {#if narrow}
    <button class="back" aria-label="返回笔记列表" onclick={() => (app.pane = 'list')}><ChevronLeft size={22} strokeWidth={2.1} />笔记</button>
  {:else if !app.sidebar}
    <div class="capsule">
      <button class="icon-btn" title="显示侧栏 Ctrl+\" aria-label="显示侧栏" onclick={() => (app.sidebar = true)}><PanelLeft size={18} /></button>
      <button class="icon-btn" title="新建 Ctrl+N" aria-label="新建笔记" onclick={() => void app.create()}><SquarePen size={17} /></button>
    </div>
  {/if}
  <div class="name grow" data-tauri-drag-region>
    {#if doc && (app.docs.length < 2 || narrow)}
      <button class="title truncate" title={doc.path ? `${doc.path}\n点按重命名` : ''} disabled={!doc.path} onclick={() => doc.path && void app.renameAsk(doc.path)}>{doc.name}</button>
      {#if doc.dirty && !app.autosaves(doc)}<i title="有未保存的修改"></i>{/if}
      {#if !narrow}<button class="x" title="关闭 Ctrl+W" aria-label="关闭文稿" onclick={() => void app.close(doc)}><X size={13} strokeWidth={2.4} /></button>{/if}
    {/if}
  </div>
  {#if doc}
    <div class="capsule segment" role="radiogroup" aria-label="视图" style:--n={visible.length} style:--i={index}>
      {#each visible as m (m.id)}
        <button role="radio" aria-checked={app.mode === m.id} aria-label={m.label} title="{m.label} {m.keys}" onclick={() => (app.mode = m.id)}><m.icon size={16} /></button>
      {/each}
    </div>
    <div class="capsule">
      {#if app.activeNote}
        {@const n = app.activeNote}
        {@const on = app.starred(n)}
        <button class="icon-btn" title={on ? '取消星标' : '加星标'} aria-label="星标" aria-pressed={on} onclick={() => app.star(n)}><Star size={17} fill={on ? 'var(--star)' : 'none'} color={on ? 'var(--star)' : 'currentColor'} /></button>
      {/if}
      {#if !narrow}<button class="icon-btn" class:on={app.outline} title="大纲 Ctrl+Shift+O" aria-label="大纲" aria-pressed={app.outline} onclick={() => (app.outline = !app.outline)}><List size={17} /></button>{/if}
      <button class="icon-btn" title="分享与导出" aria-label="分享与导出" onclick={share}><Share size={17} /></button>
      <button class="icon-btn" title="更多" aria-label="更多" onclick={more}><Ellipsis size={18} /></button>
    </div>
  {/if}
</header>

<style>
  .bar { display: flex; align-items: center; gap: 10px; flex: none; height: 52px; padding: 8px 14px 4px 14px; }
  .bar.native { padding-right: 152px; }
  .name { display: flex; align-items: center; gap: 7px; height: 100%; padding-left: 4px; }
  .name .title { min-width: 0; padding: 3px 8px; border-radius: 8px; color: var(--text-2); font-weight: 600; opacity: 1; }
  .name .title:hover:not(:disabled) { background: var(--fill); color: var(--text); }
  .name i { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); }
  .x { display: grid; place-items: center; flex: none; width: 20px; height: 20px; margin-left: -3px; border-radius: 7px; color: var(--text-3); opacity: 0.65; transition: opacity 0.15s, background 0.15s; }
  .x:hover, .x:focus-visible { background: var(--fill-2); color: var(--text); opacity: 1; }
  .back { display: flex; align-items: center; flex: none; margin-left: -8px; color: var(--accent-text); font-size: 15px; }
  .bar.narrow { gap: 8px; padding-top: calc(8px + env(safe-area-inset-top)); height: calc(52px + env(safe-area-inset-top)); }
  @media (pointer: coarse) { .back { font-size: 17px; } .name { display: none; } .bar.narrow { justify-content: space-between; } }
  .capsule { display: flex; align-items: center; flex: none; height: 36px; padding: 3px; border-radius: 18px; background: var(--capsule); box-shadow: var(--shadow-1); }
  .capsule .icon-btn { border-radius: 15px; width: 34px; }
  .segment { position: relative; }
  .segment::before {
    content: ''; position: absolute; top: 3px; bottom: 3px; left: 3px; width: 38px; border-radius: 15px; background: var(--fill-2);
    transform: translateX(calc(var(--i) * 38px)); transition: transform 0.36s var(--spring);
  }
  .segment button { position: relative; display: grid; place-items: center; width: 38px; height: 30px; border-radius: 15px; color: var(--text-2); transition: color 0.2s; }
  .segment button[aria-checked='true'] { color: var(--accent-text); }
</style>
