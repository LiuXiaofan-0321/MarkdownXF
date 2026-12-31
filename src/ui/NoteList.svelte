<script lang="ts">
  import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down'
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import FileText from '@lucide/svelte/icons/file-text'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import Star from '@lucide/svelte/icons/star'
  import { mobile, type Note } from '../lib/api'
  import { app } from '../lib/app.svelte'
  import { drag } from '../lib/drag.svelte'
  import { noteMenu } from '../lib/menus'
  import { localImage } from '../lib/rich'
  import { base, parent, period, samePath, when } from '../lib/util'

  let { narrow }: { narrow: boolean } = $props()

  const title = $derived.by(() => {
    const v = app.view
    return v.kind === 'folder' ? (v.value ? base(v.value) : (app.rootOf(v.root)?.name ?? '')) : v.kind === 'tag' ? `#${v.value}` : { all: '全部笔记', recent: '最近打开', star: '星标' }[v.kind]
  })
  type Row = { head: string } | { note: Note }
  const rows = $derived.by(() => {
    const byDate = app.settings.sort === 'modified' && app.view.kind !== 'recent'
    const out: Row[] = []
    let last = ''
    for (const note of app.shown) {
      const head = byDate ? period(note.modified) : ''
      if (head !== last) out.push({ head: (last = head) })
      out.push({ note })
    }
    return out
  })

  // 只渲染看得见的部分，上万篇笔记也不卡
  const H = mobile ? 84 : 74
  const HEAD = 34
  let box = $state<HTMLElement>()
  let top = $state(0)
  let height = $state(600)
  const offsets = $derived.by(() => {
    const o = new Array<number>(rows.length + 1)
    o[0] = 0
    rows.forEach((r, i) => (o[i + 1] = o[i]! + ('head' in r ? HEAD : H)))
    return o
  })
  const find = (y: number) => {
    let a = 0
    let b = rows.length
    while (a < b) {
      const m = (a + b) >> 1
      if (offsets[m + 1]! <= y) a = m + 1
      else b = m
    }
    return a
  }
  const from = $derived(Math.max(0, find(top) - 6))
  const to = $derived(Math.min(rows.length, find(top + height) + 7))

  $effect(() => {
    void app.view
    if (box) box.scrollTop = 0
  })

  function step(e: KeyboardEvent) {
    const list = app.shown
    const i = list.findIndex((n) => samePath(n.path, app.active?.path ?? null))
    if (e.key === 'Enter') return e.preventDefault(), app.editor?.focus()
    if (e.key === 'Delete' && app.activeNote) return void app.remove(app.activeNote.path)
    if (e.key === 'F2' && app.activeNote) return void app.renameAsk(app.activeNote.path)
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    const next = list[i + d]
    if (!d || !next || !box) return
    e.preventDefault()
    void app.openPath(next.path)
    const at = offsets[rows.findIndex((r) => 'note' in r && r.note === next)]!
    if (at < box.scrollTop + HEAD) box.scrollTop = at - HEAD
    else if (at + H > box.scrollTop + height) box.scrollTop = at + H - height
  }

  function open(e: MouseEvent, n: Note) {
    if (drag.active) return
    void app.openPath(n.path, { tab: e.ctrlKey || e.metaKey || e.button === 1 })
  }
  function sortMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const s = app.settings
    app.menu = {
      x: r.right, y: r.bottom + 6, anchor: 'right',
      items: [
        { label: '按修改时间', checked: s.sort === 'modified', run: () => (s.sort = 'modified') },
        { label: '按标题', checked: s.sort === 'title', run: () => (s.sort = 'title') },
      ],
    }
  }
  /** 库外的文件显示所在目录，其余显示文件夹 */
  const where = (n: Note) => (n.root ? parent(n.rel) || (app.rootOf(n.root)?.name ?? '') : n.path.split(/[\\/]/).slice(-3, -1).join(' › ') || '单独打开')
  const thumb = (img: HTMLImageElement, n: Note) => {
    localImage(n.path, n.image!).then((u) => (img.src = u), () => img.remove())
  }
</script>

<section class="list" class:narrow aria-label="笔记列表">
  <header data-tauri-drag-region>
    {#if narrow}<button class="back" aria-label="返回文件夹" onclick={() => (app.pane = 'side')}><ChevronLeft size={22} strokeWidth={2.1} />文件夹</button>{/if}
    <span class="grow" data-tauri-drag-region></span>
    <button class="icon-btn" title="排序" aria-label="排序" onclick={sortMenu}><ArrowUpDown size={16} /></button>
    {#if !narrow}<button class="icon-btn" title="收起这一栏" aria-label="收起笔记列表" onclick={() => (app.list = false)}><PanelLeftClose size={17} /></button>{/if}
    <button class="icon-btn" title="新建笔记 Ctrl+N" aria-label="新建笔记" onclick={() => void app.create()}><SquarePen size={18} /></button>
  </header>
  <div class="title"><h2 class="truncate">{title}</h2><small>{app.shown.length} 篇</small></div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="scroll" bind:this={box} bind:clientHeight={height} onscroll={() => (top = box!.scrollTop)} onkeydown={step} tabindex="0" role="listbox" aria-label={title}>
    <div class="track" style:height="{offsets[rows.length]}px">
      {#each rows.slice(from, to) as r, i ('head' in r ? `h:${r.head}` : r.note.path)}
        {#if 'head' in r}
          <h4 style:top="{offsets[from + i]}px">{r.head}</h4>
        {:else}
          {@const n = r.note}
          <button
            class="note" class:on={samePath(n.path, app.active?.path ?? null)} style:top="{offsets[from + i]}px" role="option" tabindex="-1"
            aria-selected={samePath(n.path, app.active?.path ?? null)}
            onpointerdown={(e) => drag.press(e, n)} onclick={(e) => open(e, n)} onauxclick={(e) => e.button === 1 && open(e, n)}
            oncontextmenu={(e) => { e.preventDefault(); app.menu = { x: e.clientX, y: e.clientY, items: noteMenu(n) } }}
          >
            <span class="text">
              <b class="truncate">{#if app.starred(n)}<Star size={11} fill="var(--star)" color="var(--star)" />{/if}{n.title}</b>
              <span class="sub"><time>{when(n.modified)}</time><span class="truncate">{n.excerpt || '没有更多内容'}</span></span>
              <span class="where truncate">{#if n.root}<FolderOpen size={11} />{:else}<FileText size={11} />{/if}{where(n)}</span>
            </span>
            {#if n.image}<img alt="" use:thumb={n} />{/if}
          </button>
        {/if}
      {/each}
    </div>
    {#if !app.shown.length}
      <div class="empty">
        <p>{app.view.kind === 'star' ? '给常用的笔记加上星标，它们会出现在这里。' : app.view.kind === 'recent' ? '打开过的笔记会出现在这里。' : '这里还没有笔记。'}</p>
        {#if app.view.kind === 'all' || app.view.kind === 'folder'}<div><button class="btn" onclick={() => void app.create()}>新建笔记</button>{#if app.view.kind === 'all'}<button class="btn" onclick={() => void app.openFolder()}>打开文件夹…</button>{/if}</div>{/if}
      </div>
    {/if}
  </div>
</section>

<style>
  .list { display: flex; flex-direction: column; flex: none; width: 284px; border-right: 1px solid var(--line-2); }
  .list.narrow { flex: 1; min-width: 0; width: auto; border: 0; padding-top: env(safe-area-inset-top); }
  header { display: flex; align-items: center; height: 52px; padding: 8px 10px 0; gap: 2px; }
  .title { display: flex; align-items: baseline; gap: 8px; padding: 2px 18px 8px; }
  h2 { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.3; }
  .title small { flex: none; color: var(--text-3); font-size: 12px; }
  .scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 16px; }
  .scroll:focus-visible { outline: none; }
  .track { position: relative; }
  h4 { position: absolute; left: 10px; height: 34px; padding-top: 13px; color: var(--text-3); font-size: 11.5px; font-weight: 600; margin: 0; }
  .note {
    position: absolute; left: 0; right: 0; display: flex; align-items: center; gap: 10px; height: 72px; padding: 0 10px; border-radius: 12px;
    text-align: left; transition: background 0.12s;
  }
  .note:hover { background: var(--fill); }
  .note.on { background: var(--accent-soft); }
  .text { display: grid; flex: 1; gap: 1.5px; min-width: 0; }
  b { display: block; font-size: 13.5px; font-weight: 600; }
  b :global(svg) { margin-right: 4px; vertical-align: -0.5px; }
  .sub { display: flex; gap: 7px; min-width: 0; color: var(--text-2); font-size: 12.5px; }
  time { flex: none; color: var(--text); opacity: 0.82; font-variant-numeric: tabular-nums; }
  .where { color: var(--text-3); font-size: 11.5px; }
  .where :global(svg) { margin-right: 4px; vertical-align: -1px; }
  img { flex: none; width: 44px; height: 44px; border-radius: 9px; object-fit: cover; box-shadow: 0 0 0 0.5px var(--line); }
  .empty { display: grid; gap: 14px; justify-items: center; padding: 72px 24px; color: var(--text-3); text-align: center; line-height: 1.6; }
  .empty div { display: flex; gap: 8px; }
  .back { display: flex; align-items: center; height: 100%; margin-left: -4px; color: var(--accent-text); font-size: 15px; }
  @media (pointer: coarse) {
    header { height: 50px; padding: 4px 12px 0; } .back { font-size: 17px; }
    h2 { font-size: 32px; } .title { padding: 2px 20px 10px; } .title small { font-size: 14px; }
    .scroll { padding: 0 12px calc(24px + env(safe-area-inset-bottom)); }
    .note { height: 82px; padding: 0 12px; border-radius: 15px; } b { font-size: 16px; } .sub { font-size: 14px; } .where { font-size: 13px; }
    img { width: 54px; height: 54px; }
  }
</style>
