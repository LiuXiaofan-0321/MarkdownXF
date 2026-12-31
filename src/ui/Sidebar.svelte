<script lang="ts">
  import Clock from '@lucide/svelte/icons/clock'
  import Cloud from '@lucide/svelte/icons/cloud'
  import CloudAlert from '@lucide/svelte/icons/cloud-alert'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import NotebookText from '@lucide/svelte/icons/notebook-text'
  import PanelLeft from '@lucide/svelte/icons/panel-left'
  import Plus from '@lucide/svelte/icons/plus'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import Rows from '@lucide/svelte/icons/rows-3'
  import Search from '@lucide/svelte/icons/search'
  import Settings from '@lucide/svelte/icons/settings'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import Star from '@lucide/svelte/icons/star'
  import { mobile } from '../lib/api'
  import { app, type View } from '../lib/app.svelte'
  import { ago } from '../lib/util'
  import Tree from './Tree.svelte'

  let { tight, narrow }: { tight: boolean; narrow: boolean } = $props()

  const smart = [
    { kind: 'all', label: '全部笔记', icon: NotebookText },
    { kind: 'recent', label: '最近打开', icon: Clock },
    { kind: 'star', label: '星标', icon: Star },
  ] as const
  const stars = $derived([...app.stars].length)
  const is = (kind: View['kind'], value?: string) => app.list && app.view.kind === kind && (app.view as { value?: string }).value === value
  let moreTags = $state(false)

  function addMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    app.menu = {
      x: r.right, y: r.bottom + 6, anchor: 'right',
      items: [
        { label: '打开文件夹…', icon: FolderOpen, keys: 'Ctrl Shift K', run: () => void app.openFolder() },
        { label: '新建文件夹', icon: FolderPlus, keys: 'Ctrl Shift N', disabled: !app.roots.some((x) => !x.missing), run: () => void app.newFolder() },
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

<aside class="side" class:tight class:narrow aria-label="侧栏">
  <header data-tauri-drag-region>
    {#if !narrow}<button class="icon-btn" title="隐藏侧栏 Ctrl+\\" aria-label="隐藏侧栏" onclick={() => (app.sidebar = false)}><PanelLeft size={18} /></button>{/if}
    <span class="grow" data-tauri-drag-region></span>
    {#if !narrow && !app.list}
      <button class="icon-btn" title="显示笔记列表" aria-label="显示笔记列表" onclick={() => (app.list = true)}><Rows size={17} /></button>
      <button class="icon-btn" title="新建笔记 Ctrl+N" aria-label="新建笔记" onclick={() => void app.create()}><SquarePen size={17} /></button>
    {/if}
  </header>
  <button class="search" onclick={() => (app.palette = true)}><Search size={14} strokeWidth={2} /><span class="grow">搜索</span>{#if !mobile}<kbd>Ctrl K</kbd>{/if}</button>

  <nav>
    {#each smart as s (s.kind)}
      <button class="row" class:on={is(s.kind)} onclick={() => app.select({ kind: s.kind })}>
        <s.icon size={16} /><span class="grow">{s.label}</span>
        <small>{s.kind === 'all' ? app.notes.length || '' : s.kind === 'star' ? stars || '' : ''}</small>
      </button>
    {/each}
    <h4><span class="grow">文件夹</span><button class="icon-btn add" title="打开或新建文件夹" aria-label="打开或新建文件夹" onclick={addMenu}><Plus size={15} /></button></h4>
    {#if app.missing}
      <div class="lost"><p>{app.missing}</p><button class="btn" onclick={() => void app.chooseLibrary()}>重新选择</button></div>
    {/if}
    <div role="tree" aria-label="文件夹">{#each app.roots as f (f.root)}<Tree folder={f} />{/each}</div>
    <button class="row open" onclick={() => void app.openFolder()}><FolderOpen size={16} /><span class="grow">打开文件夹…</span></button>
    {#if app.tags.length}
      <h4>标签</h4>
      <div class="tags">
        {#each moreTags ? app.tags : app.tags.slice(0, 12) as [t, n] (t)}
          <button class="tag" class:on={is('tag', t)} title="{n} 篇" onclick={() => app.select(is('tag', t) ? { kind: 'all' } : { kind: 'tag', value: t })}>#{t}</button>
        {/each}
        {#if app.tags.length > 12}<button class="tag more" onclick={() => (moreTags = !moreTags)}>{moreTags ? '收起' : `还有 ${app.tags.length - 12} 个`}</button>{/if}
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
    display: flex; flex-direction: column; flex: none; width: 236px; margin: 8px 0 8px 8px; border-radius: 16px; background: var(--side);
    box-shadow: 0 0 0 0.5px var(--line), 0 2px 12px rgba(0, 0, 0, 0.045); animation: in 0.36s var(--spring); z-index: 2;
  }
  .side.tight { width: 208px; }
  .side.narrow { flex: 1; width: auto; margin: 0; border-radius: 0; box-shadow: none; padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom); }
  @keyframes in { from { transform: translateX(-20px); opacity: 0; } }
  header { display: flex; align-items: center; height: 44px; padding: 4px 8px 0; }
  .search {
    display: flex; align-items: center; gap: 7px; height: 30px; margin: 0 10px 10px; padding: 0 9px; border-radius: 10px;
    background: var(--fill); color: var(--text-2); text-align: left; transition: background 0.15s;
  }
  .search:hover { background: var(--fill-2); }
  nav { flex: 1; min-height: 0; overflow-y: auto; padding: 0 10px 12px; scrollbar-gutter: stable both-edges; margin: 0 -5px; }
  .row { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 9px; border-radius: 9px; text-align: left; }
  .row :global(svg) { color: var(--accent-text); }
  .row:hover { background: var(--fill); }
  .row.on { background: var(--fill-2); font-weight: 600; }
  .row small { color: var(--text-3); font-size: 11.5px; font-weight: 400; font-variant-numeric: tabular-nums; }
  .row.open { padding-left: 20px; color: var(--text-3); } .row.open :global(svg) { color: var(--text-3); }
  .row.open:hover { color: var(--text); }
  h4 { display: flex; align-items: center; height: 26px; margin: 16px 0 3px; padding: 0 2px 0 9px; color: var(--text-3); font-size: 11.5px; font-weight: 600; }
  .add { width: 26px; height: 24px; }
  .tags { display: flex; flex-wrap: wrap; gap: 5px; padding: 3px 7px; }
  .tag { max-width: 100%; padding: 3px 9px; border-radius: 12px; background: var(--fill); color: var(--text-2); font-size: 12px; overflow: hidden; text-overflow: ellipsis; transition: background 0.15s; }
  .tag:hover { background: var(--fill-2); }
  .tag.on { background: var(--accent); color: #fff; }
  .tag.more { background: none; color: var(--text-3); }
  .lost { display: grid; gap: 9px; justify-items: start; margin: 2px 4px 8px; padding: 10px 12px; border-radius: 11px; background: color-mix(in srgb, var(--orange) 12%, transparent); line-height: 1.55; }
  footer { display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-top: 0.5px solid var(--line); }
  .status { display: flex; align-items: center; flex: 1; gap: 7px; min-width: 0; height: 30px; padding: 0 8px; border-radius: 9px; color: var(--text-2); font-size: 12px; }
  .status:hover { background: var(--fill); }
  .status.warn { color: var(--orange); }
  .status.spin :global(svg) { animation: spin 1s linear infinite; }
  @media (pointer: coarse) {
    .search { height: 40px; margin: 0 16px 12px; border-radius: 12px; font-size: 16px; }
    nav { padding: 0 14px 20px; } .row { height: 46px; gap: 12px; font-size: 17px; border-radius: 12px; } .row small { font-size: 15px; }
    h4 { height: 36px; font-size: 14px; } .add { width: 40px; height: 36px; } .tag { padding: 7px 14px; border-radius: 17px; font-size: 14px; }
    .status { height: 42px; font-size: 14px; }
  }
  @keyframes spin { to { transform: rotate(1turn); } }
</style>
