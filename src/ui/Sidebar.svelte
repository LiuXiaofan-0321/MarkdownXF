<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import Clock from '@lucide/svelte/icons/clock'
  import Cloud from '@lucide/svelte/icons/cloud'
  import CloudAlert from '@lucide/svelte/icons/cloud-alert'
  import FilePlus from '@lucide/svelte/icons/file-plus'
  import Folder from '@lucide/svelte/icons/folder'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import NotebookText from '@lucide/svelte/icons/notebook-text'
  import PanelLeft from '@lucide/svelte/icons/panel-left'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Plus from '@lucide/svelte/icons/plus'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import Search from '@lucide/svelte/icons/search'
  import Settings from '@lucide/svelte/icons/settings'
  import Star from '@lucide/svelte/icons/star'
  import Trash from '@lucide/svelte/icons/trash-2'
  import { slide } from 'svelte/transition'
  import { app, type View } from '../lib/app.svelte'
  import { ago, base, parent } from '../lib/util'

  let { tight }: { tight: boolean } = $props()

  const smart = [
    { kind: 'all', label: '全部笔记', icon: NotebookText },
    { kind: 'recent', label: '最近打开', icon: Clock },
    { kind: 'star', label: '星标', icon: Star },
  ] as const
  const counts = $derived.by(() => {
    const m = new Map<string, number>()
    for (const n of app.notes) for (let p = parent(n.rel); p; p = parent(p)) m.set(p, (m.get(p) ?? 0) + 1)
    return m
  })
  const is = (kind: View['kind'], value?: string) => app.view.kind === kind && (app.view as { value?: string }).value === value
  const children = (rel: string) => app.folders.filter((f) => parent(f) === rel)
  let moreTags = $state(false)

  function toggle(rel: string) {
    app.open = app.open.includes(rel) ? app.open.filter((f) => f !== rel) : [...app.open, rel]
  }
  function menu(e: MouseEvent, rel: string) {
    e.preventDefault()
    app.menu = {
      x: e.clientX, y: e.clientY,
      items: [
        { label: '在这里新建笔记', icon: FilePlus, run: () => void app.create(rel) },
        { label: '新建子文件夹', icon: FolderPlus, run: () => void app.newFolder(rel) },
        '-',
        { label: '重命名', icon: Pencil, run: () => void app.renameFolder(rel) },
        { label: '删除', icon: Trash, danger: true, run: () => void app.removeFolder(rel) },
      ],
    }
  }
  const status = $derived.by(() => {
    if (!app.sync) return { text: '仅保存在本机', icon: Cloud, tone: '' }
    if (app.syncing) return { text: '正在同步…', icon: RefreshCw, tone: 'spin' }
    if (app.sync.conflicts.length) return { text: `${app.sync.conflicts.length} 处待处理`, icon: CloudAlert, tone: 'warn' }
    if (app.syncError) return { text: app.syncError.kind === 'offline' ? '离线，稍后同步' : '同步未完成', icon: CloudAlert, tone: 'warn' }
    if (app.sync.pending) return { text: `${app.sync.pending} 项待上传`, icon: Cloud, tone: '' }
    return { text: app.sync.lastSync ? `${ago(app.sync.lastSync)}已同步` : '尚未同步', icon: Cloud, tone: '' }
  })
  function statusClick() {
    if (!app.sync) {
      app.settingsTab = 'sync'
      app.sheet = 'settings'
    } else if (app.sync.conflicts.length) app.sheet = 'conflicts'
    else void app.syncNow()
  }
</script>

{#snippet tree(rel: string, depth: number)}
  {#each children(rel) as f (f)}
    {@const kids = children(f)}
    <div class="row" class:on={is('folder', f)} style:padding-left="{8 + depth * 15}px" data-folder={f} role="treeitem" aria-selected={is('folder', f)} tabindex="-1" oncontextmenu={(e) => menu(e, f)}>
      <button class="twist" class:open={app.open.includes(f)} class:none={!kids.length} aria-label="展开或收起 {base(f)}" onclick={() => toggle(f)}><ChevronRight size={12} strokeWidth={2.4} /></button>
      <button class="label" onclick={() => app.select({ kind: 'folder', value: f })} ondblclick={() => kids.length && toggle(f)}>
        <Folder size={16} /><span class="truncate grow">{base(f)}</span><small>{counts.get(f) ?? ''}</small>
      </button>
    </div>
    {#if kids.length && app.open.includes(f)}<div transition:slide={{ duration: 180 }}>{@render tree(f, depth + 1)}</div>{/if}
  {/each}
{/snippet}

<aside class="side no-print" class:tight aria-label="笔记库">
  <header data-tauri-drag-region>
    <button class="icon-btn" title="隐藏侧栏" aria-label="隐藏侧栏" onclick={() => (app.sidebar = false)}><PanelLeft size={18} /></button>
    <span class="grow" data-tauri-drag-region></span>
  </header>
  <button class="search" onclick={() => (app.palette = true)}><Search size={14} strokeWidth={2} /><span class="grow">搜索</span><kbd>Ctrl K</kbd></button>

  <nav>
    {#if app.library}
      {#each smart as s (s.kind)}
        <button class="row label" class:on={is(s.kind)} onclick={() => app.select({ kind: s.kind })}>
          <s.icon size={16} /><span class="grow">{s.label}</span>
          <small>{s.kind === 'all' ? app.notes.length || '' : s.kind === 'star' ? app.notes.filter((n) => app.stars.has(n.rel)).length || '' : ''}</small>
        </button>
      {/each}
      <h4 data-folder=""><span class="grow truncate">{app.library.name}</span><button class="icon-btn add" title="新建文件夹" aria-label="新建文件夹" onclick={() => void app.newFolder()}><Plus size={15} /></button></h4>
      <div role="tree" aria-label="文件夹">{@render tree('', 0)}</div>
      {#if !app.folders.length}<p class="hint">还没有文件夹</p>{/if}
      {#if app.tags.length}
        <h4>标签</h4>
        <div class="tags">
          {#each moreTags ? app.tags : app.tags.slice(0, 12) as [t, n] (t)}
            <button class="tag" class:on={is('tag', t)} title="{n} 篇" onclick={() => app.select(is('tag', t) ? { kind: 'all' } : { kind: 'tag', value: t })}>#{t}</button>
          {/each}
          {#if app.tags.length > 12}<button class="tag more" onclick={() => (moreTags = !moreTags)}>{moreTags ? '收起' : `还有 ${app.tags.length - 12} 个`}</button>{/if}
        </div>
      {/if}
    {:else}
      <div class="none-lib">
        <p>{app.missing ?? '选一个文件夹作为笔记库，就能在这里浏览和搜索。'}</p>
        <button class="btn" onclick={() => void app.chooseLibrary()}>选择文件夹</button>
      </div>
    {/if}
  </nav>

  <footer>
    <button class="status {status.tone}" title={app.syncError?.message ?? (app.sync ? `${app.sync.repo} · 点按立即同步` : '设置 GitHub 同步')} onclick={statusClick}>
      <status.icon size={15} /><span class="truncate">{status.text}</span>
    </button>
    <button class="icon-btn" title="设置 Ctrl+," aria-label="设置" onclick={() => (app.sheet = 'settings')}><Settings size={17} /></button>
  </footer>
</aside>

<style>
  .side {
    display: flex; flex-direction: column; flex: none; width: 224px; margin: 8px 0 8px 8px; border-radius: 16px; background: var(--side);
    box-shadow: 0 0 0 0.5px var(--line), 0 2px 12px rgba(0, 0, 0, 0.045); animation: in 0.36s var(--spring); z-index: 2;
  }
  .side.tight { width: 204px; }
  @keyframes in { from { transform: translateX(-20px); opacity: 0; } }
  header { display: flex; align-items: center; height: 44px; padding: 4px 8px 0; }
  .search {
    display: flex; align-items: center; gap: 7px; height: 30px; margin: 0 10px 10px; padding: 0 9px; border-radius: 10px;
    background: var(--fill); color: var(--text-2); text-align: left; transition: background 0.15s;
  }
  .search:hover { background: var(--fill-2); }
  nav { flex: 1; min-height: 0; overflow-y: auto; padding: 0 10px 12px; scrollbar-gutter: stable both-edges; margin: 0 -5px; }
  .row { display: flex; align-items: center; width: 100%; height: 30px; border-radius: 9px; }
  .label { display: flex; align-items: center; flex: 1; gap: 8px; min-width: 0; height: 100%; text-align: left; }
  .row.label { flex: none; height: 30px; padding: 0 9px; }
  .label :global(svg) { color: var(--accent-text); }
  .row:hover { background: var(--fill); }
  .row.on { background: var(--fill-2); font-weight: 600; }
  :global(.dropping) .row[data-folder]:hover, :global([data-folder].drop) { background: var(--accent-soft) !important; box-shadow: inset 0 0 0 1.5px var(--accent); }
  .row small { padding-right: 9px; color: var(--text-3); font-size: 11.5px; font-weight: 400; font-variant-numeric: tabular-nums; }
  .row.label small { padding-right: 0; }
  .twist { display: grid; place-items: center; width: 16px; height: 22px; margin-right: 2px; color: var(--text-3); }
  .twist :global(svg) { transition: transform 0.25s var(--spring); }
  .twist.open :global(svg) { transform: rotate(90deg); }
  .twist.none { visibility: hidden; }
  h4 { display: flex; align-items: center; height: 26px; margin: 16px 0 3px; padding: 0 2px 0 9px; border-radius: 8px; color: var(--text-3); font-size: 11.5px; font-weight: 600; }
  .add { width: 26px; height: 24px; }
  .hint { padding: 4px 9px; color: var(--text-3); }
  .tags { display: flex; flex-wrap: wrap; gap: 5px; padding: 3px 7px; }
  .tag { max-width: 100%; padding: 3px 9px; border-radius: 12px; background: var(--fill); color: var(--text-2); font-size: 12px; overflow: hidden; text-overflow: ellipsis; transition: background 0.15s; }
  .tag:hover { background: var(--fill-2); }
  .tag.on { background: var(--accent); color: #fff; }
  .tag.more { background: none; color: var(--text-3); }
  .none-lib { display: grid; gap: 12px; justify-items: start; padding: 8px 9px; color: var(--text-2); line-height: 1.6; }
  footer { display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-top: 0.5px solid var(--line); }
  .status { display: flex; align-items: center; flex: 1; gap: 7px; min-width: 0; height: 30px; padding: 0 8px; border-radius: 9px; color: var(--text-2); font-size: 12px; }
  .status:hover { background: var(--fill); }
  .status.warn { color: var(--orange); }
  .status.spin :global(svg) { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(1turn); } }
</style>
