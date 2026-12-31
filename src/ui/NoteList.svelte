<script lang="ts">
  import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down'
  import Copy from '@lucide/svelte/icons/copy'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import FolderInput from '@lucide/svelte/icons/folder-input'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import PanelLeft from '@lucide/svelte/icons/panel-left'
  import Pencil from '@lucide/svelte/icons/pencil'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import Star from '@lucide/svelte/icons/star'
  import Trash from '@lucide/svelte/icons/trash-2'
  import { call, type Note } from '../lib/api'
  import { app, type Menu } from '../lib/app.svelte'
  import { localImage } from '../lib/rich'
  import { base, parent, period, samePath, stem, when } from '../lib/util'

  let { narrow }: { narrow: boolean } = $props()

  const title = $derived.by(() => {
    const v = app.view
    return v.kind === 'folder' ? base(v.value) : v.kind === 'tag' ? `#${v.value}` : { all: '全部笔记', recent: '最近打开', star: '星标' }[v.kind]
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
  const H = 74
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
    if (e.key === 'Delete' && app.active?.path) return void app.remove(app.active.path)
    if (e.key === 'F2' && app.active?.path) return void app.renameAsk(app.active.path)
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    const next = list[i + d]
    if (!d || !next || !box) return
    e.preventDefault()
    void app.openPath(next.path)
    const at = offsets[rows.findIndex((r) => 'note' in r && r.note === next)]!
    if (at < box.scrollTop + HEAD) box.scrollTop = at - HEAD
    else if (at + H > box.scrollTop + height) box.scrollTop = at + H - height
  }

  const moveItems = (n: Note): Menu =>
    ['', ...app.folders].map((f) => ({
      label: f || app.library!.name, checked: parent(n.rel) === f, run: () => void app.move(n.path, f),
    }))
  export function noteMenu(n: Note): Menu {
    return [
      { label: '在新标签页打开', icon: ExternalLink, run: () => void app.openPath(n.path, { tab: true }) },
      { label: app.stars.has(n.rel) ? '取消星标' : '加星标', icon: Star, run: () => app.star(n) },
      '-',
      { label: '重命名', icon: Pencil, keys: 'F2', run: () => void app.renameAsk(n.path) },
      { label: '制作副本', icon: Copy, run: () => void app.try(async () => app.create(parent(n.rel), (await call('open_doc', { path: n.path })).text, `${stem(n.path)} 副本`)) },
      { label: '移到', icon: FolderInput, items: moveItems(n) },
      { label: '在资源管理器中显示', icon: FolderOpen, run: () => void app.try(() => call('reveal', { path: n.path })) },
      '-',
      { label: '删除', icon: Trash, keys: 'Del', danger: true, run: () => void app.remove(n.path) },
    ]
  }

  // 拖到左侧文件夹即可移动
  let ghost = $state<{ x: number; y: number; title: string } | null>(null)
  function press(e: PointerEvent, n: Note) {
    if (e.button !== 0) return
    const { clientX: x, clientY: y } = e
    let target: HTMLElement | null = null
    const move = (m: PointerEvent) => {
      if (!ghost && Math.hypot(m.clientX - x, m.clientY - y) < 7) return
      ghost = { x: m.clientX, y: m.clientY, title: n.title }
      const over = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-folder]') ?? null
      if (over !== target) {
        target?.classList.remove('drop')
        target = over
        target?.classList.add('drop')
      }
    }
    const end = (u: Event) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      target?.classList.remove('drop')
      if (ghost && target && u.type === 'pointerup') void app.move(n.path, target.dataset.folder!)
      setTimeout(() => (ghost = null))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  function open(e: MouseEvent, n: Note) {
    if (ghost) return
    void app.openPath(n.path, { tab: e.ctrlKey || e.metaKey || e.button === 1 })
    if (narrow) app.sidebar = app.list = false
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
  const thumb = (img: HTMLImageElement, n: Note) => {
    localImage(n.path, n.image!).then((u) => (img.src = u), () => img.remove())
  }
</script>

<section class="list no-print" class:narrow aria-label="笔记列表">
  <header data-tauri-drag-region>
    {#if !app.sidebar}<button class="icon-btn" title="显示侧栏" aria-label="显示侧栏" onclick={() => (app.sidebar = true)}><PanelLeft size={18} /></button>{/if}
    <span class="grow" data-tauri-drag-region></span>
    <button class="icon-btn" title="排序" aria-label="排序" onclick={sortMenu}><ArrowUpDown size={16} /></button>
    <button class="icon-btn" title="新建笔记 Ctrl+N" aria-label="新建笔记" onclick={() => void app.create()}><SquarePen size={18} /></button>
  </header>
  <div class="title"><h2 class="truncate">{title}</h2><small>{app.shown.length} 篇</small></div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="scroll" bind:this={box} bind:clientHeight={height} onscroll={() => (top = box!.scrollTop)} onkeydown={step} tabindex="0" role="listbox" aria-label={title}>
    <div class="track" style:height="{offsets[rows.length]}px">
      {#each rows.slice(from, to) as r, i ('head' in r ? `h:${r.head}` : r.note.rel)}
        {#if 'head' in r}
          <h4 style:top="{offsets[from + i]}px">{r.head}</h4>
        {:else}
          {@const n = r.note}
          <button
            class="note" class:on={samePath(n.path, app.active?.path ?? null)} style:top="{offsets[from + i]}px" role="option" tabindex="-1"
            aria-selected={samePath(n.path, app.active?.path ?? null)}
            onpointerdown={(e) => press(e, n)} onclick={(e) => open(e, n)} onauxclick={(e) => e.button === 1 && open(e, n)}
            oncontextmenu={(e) => { e.preventDefault(); app.menu = { x: e.clientX, y: e.clientY, items: noteMenu(n) } }}
          >
            <span class="text">
              <b class="truncate">{#if app.stars.has(n.rel)}<Star size={11} fill="var(--star)" color="var(--star)" />{/if}{n.title}</b>
              <span class="sub"><time>{when(n.modified)}</time><span class="truncate">{n.excerpt || '没有更多内容'}</span></span>
              <span class="where truncate"><FolderOpen size={11} />{parent(n.rel) || app.library!.name}</span>
            </span>
            {#if n.image}<img alt="" use:thumb={n} />{/if}
          </button>
        {/if}
      {/each}
    </div>
    {#if !app.shown.length}
      <div class="empty">
        <p>{app.view.kind === 'star' ? '给常用的笔记加上星标，它们会出现在这里。' : app.view.kind === 'recent' ? '打开过的笔记会出现在这里。' : '这里还没有笔记。'}</p>
        {#if app.view.kind === 'all' || app.view.kind === 'folder'}<button class="btn" onclick={() => void app.create()}>新建笔记</button>{/if}
      </div>
    {/if}
  </div>
</section>
{#if ghost}<div class="ghost glass" style:left="{ghost.x + 12}px" style:top="{ghost.y + 8}px">{ghost.title}</div>{/if}

<style>
  .list { display: flex; flex-direction: column; flex: none; width: 284px; border-right: 1px solid var(--line-2); }
  .list.narrow { flex: 1; width: auto; border: 0; }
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
  .ghost { position: fixed; z-index: 99; max-width: 220px; padding: 7px 14px; border-radius: 11px; font-weight: 600; pointer-events: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
