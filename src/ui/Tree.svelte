<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import FileText from '@lucide/svelte/icons/file-text'
  import FolderIcon from '@lucide/svelte/icons/folder'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import NotebookText from '@lucide/svelte/icons/notebook-text'
  import Ellipsis from '@lucide/svelte/icons/ellipsis'
  import { slide } from 'svelte/transition'
  import type { Folder, Note } from '../lib/api'
  import { app, type Menu } from '../lib/app.svelte'
  import { folderMenu, noteMenu, rootMenu } from '../lib/menus'
  import { drag } from '../lib/drag.svelte'
  import { base, parent, samePath, stem } from '../lib/util'

  let { folder }: { folder: Folder } = $props()
  const LIMIT = 300
  const order = new Intl.Collator('zh-CN', { numeric: true }).compare
  const isOpen = (rel: string) => app.open.includes(app.keyOf(folder.root, rel))
  const top = $derived(isOpen(''))

  /** 每个文件夹直接包含的内容，以及连同下级一共多少篇 */
  const tree = $derived.by(() => {
    const files = new Map<string, Note[]>()
    const dirs = new Map<string, string[]>()
    const count = new Map<string, number>()
    for (const n of folder.notes) {
      const at = parent(n.rel)
      const list = files.get(at)
      if (list) list.push(n)
      else files.set(at, [n])
      for (let p = at; p; p = parent(p)) count.set(p, (count.get(p) ?? 0) + 1)
    }
    for (const f of folder.folders) {
      // 项目里常有一大堆和文稿无关的目录，没有 Markdown 的不列出来
      if (!folder.main && !count.has(f) && ![...app.fresh].some((k) => k === app.keyOf(folder.root, f) || k.startsWith(app.keyOf(folder.root, f) + '/'))) continue
      const at = parent(f)
      const list = dirs.get(at)
      if (list) list.push(f)
      else dirs.set(at, [f])
    }
    for (const l of dirs.values()) l.sort(order)
    for (const l of files.values()) l.sort((a, b) => order(a.rel, b.rel))
    return { files, dirs, count }
  })
  const on = (rel: string) => app.view.kind === 'folder' && samePath(app.view.root, folder.root) && app.view.value === rel

  function toggle(rel: string) {
    const key = app.keyOf(folder.root, rel)
    app.open = app.open.includes(key) ? app.open.filter((k) => k !== key) : [...app.open, key]
  }
  /** 列表收起时，点文件夹只负责展开；列表在旁边时同时显示其中的笔记 */
  function pick(rel: string) {
    if (!app.list && !app.narrow) return toggle(rel)
    if (on(rel) && !app.narrow) return toggle(rel)
    app.select({ kind: 'folder', root: folder.root, value: rel })
    if (!isOpen(rel)) toggle(rel)
  }
  const menu = (e: MouseEvent, items: Menu) => {
    e.preventDefault()
    e.stopPropagation()
    app.menu = { x: e.clientX, y: e.clientY, items }
  }
  function open(e: MouseEvent, n: Note) {
    if (drag.active) return
    void app.openPath(n.path, { tab: e.ctrlKey || e.metaKey || e.button === 1 })
  }
</script>

{#snippet branch(rel: string, depth: number)}
  {#each tree.dirs.get(rel) ?? [] as f (f)}
    {@const shown = isOpen(f)}
    <button class="row" class:on={on(f)} style:--d={depth} data-root={folder.root} data-folder={f} role="treeitem" aria-selected={on(f)} aria-expanded={shown} title={base(f)} onclick={() => pick(f)} oncontextmenu={(e) => menu(e, folderMenu(folder.root, f))}>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <span class="twist" class:open={shown} onclick={(e) => { e.stopPropagation(); toggle(f) }}><ChevronRight size={12} strokeWidth={2.4} /></span>
      {#if shown}<FolderOpen size={16} />{:else}<FolderIcon size={16} />{/if}
      <span class="truncate grow">{base(f)}</span><small>{tree.count.get(f) ?? ''}</small>
    </button>
    {#if shown}<div role="group" transition:slide={{ duration: 180 }}>{@render branch(f, depth + 1)}</div>{/if}
  {/each}
  {@const files = tree.files.get(rel) ?? []}
  {#each files.slice(0, LIMIT) as n (n.path)}
    {@const current = samePath(n.path, app.active?.path ?? null)}
    <button class="row file" class:current style:--d={depth} role="treeitem" aria-selected={current} title={n.rel} onpointerdown={(e) => drag.press(e, n)} onclick={(e) => open(e, n)} onauxclick={(e) => e.button === 1 && open(e, n)} oncontextmenu={(e) => menu(e, noteMenu(n))}>
      <span class="twist"></span><FileText size={15} /><span class="truncate grow">{stem(n.path)}</span>
    </button>
  {/each}
  {#if files.length > LIMIT}<button class="row file rest" style:--d={depth} onclick={() => app.select({ kind: 'folder', root: folder.root, value: rel })}><span class="twist"></span>还有 {files.length - LIMIT} 篇，在列表中查看</button>{/if}
{/snippet}

<div class="root">
  <div class="head" class:on={on('')} class:lost={!!folder.missing} data-root={folder.missing ? undefined : folder.root} data-folder={folder.missing ? undefined : ''}>
    <button class="row" role="treeitem" aria-selected={on('')} aria-expanded={top} title={folder.missing ?? folder.root} disabled={folder.loading} onclick={() => (folder.missing ? app.say(folder.missing) : pick(''))} oncontextmenu={(e) => menu(e, rootMenu(folder))}>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <span class="twist" class:open={top} onclick={(e) => { e.stopPropagation(); toggle('') }}><ChevronRight size={12} strokeWidth={2.4} /></span>
      {#if folder.main}<NotebookText size={16} />{:else if top}<FolderOpen size={16} />{:else}<FolderIcon size={16} />{/if}
      <b class="truncate grow">{folder.name}</b>
      <small>{folder.loading ? '读取中…' : folder.missing ? '找不到' : folder.notes.length || ''}</small>
    </button>
    <button class="more" aria-label="「{folder.name}」的更多操作" onclick={(e) => { const r = e.currentTarget.getBoundingClientRect(); app.menu = { x: r.left, y: r.bottom + 4, items: rootMenu(folder) } }}><Ellipsis size={15} /></button>
  </div>
  {#if top && !folder.missing && !folder.loading}
    <div role="group" transition:slide={{ duration: 180 }}>
      {@render branch('', 1)}
      {#if !folder.notes.length && !(tree.dirs.get('') ?? []).length}<p>里面还没有 Markdown 文件</p>{/if}
    </div>
  {/if}
</div>

<style>
  .root { margin-bottom: 2px; }
  .row { display: flex; align-items: center; gap: 7px; width: 100%; height: 28px; padding: 0 9px 0 calc(4px + var(--d, 0) * 14px); border-radius: 8px; text-align: left; }
  .row :global(svg.lucide) { color: var(--accent-text); }
  .row:hover, .head:hover { background: var(--fill); }
  .row.on, .head.on { background: var(--fill-2); font-weight: 600; }
  .head { position: relative; border-radius: 8px; }
  .head .row, .head .row:hover { height: 30px; background: none; opacity: 1; }
  .head b { font-weight: 600; }
  .lost { opacity: 0.55; }
  .file { color: var(--text-2); }
  .file :global(svg.lucide) { color: var(--text-3); }
  .file.current { background: var(--accent-soft); color: var(--text); font-weight: 600; }
  .file.current :global(svg.lucide) { color: var(--accent-text); }
  .rest { color: var(--accent-text); font-size: 12px; }
  .twist { display: grid; place-items: center; flex: none; width: 16px; height: 22px; margin-right: -4px; border-radius: 5px; }
  .twist :global(svg.lucide) { color: var(--text-3); transition: transform 0.25s var(--spring); }
  .twist.open :global(svg.lucide) { transform: rotate(90deg); }
  span.twist:not(:empty):hover { background: var(--fill-2); }
  small { flex: none; color: var(--text-3); font-size: 11.5px; font-weight: 400; font-variant-numeric: tabular-nums; }
  .more { position: absolute; right: 4px; top: 4px; display: grid; place-items: center; width: 24px; height: 22px; border-radius: 6px; color: var(--text-2); opacity: 0; }
  .head:hover .more, .more:focus-visible { opacity: 1; }
  .head:hover small { opacity: 0; }
  .more:hover { background: var(--fill-2); }
  p { padding: 4px 9px 6px 30px; color: var(--text-3); font-size: 12px; }
  :global([data-folder].drop) { background: var(--accent-soft) !important; box-shadow: inset 0 0 0 1.5px var(--accent); }
  @media (pointer: coarse) {
    .row, .head .row { height: 44px; font-size: 16px; gap: 11px; border-radius: 11px; }
    .more { display: none; } .head:hover small { opacity: 1; } small { font-size: 14px; }
    .twist { width: 26px; height: 40px; }
  }
</style>
