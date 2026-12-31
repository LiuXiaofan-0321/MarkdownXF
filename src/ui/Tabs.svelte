<script lang="ts">
  import X from '@lucide/svelte/icons/x'
  import { flip } from 'svelte/animate'
  import { call } from '../lib/api'
  import { app, type Doc } from '../lib/app.svelte'

  function menu(e: MouseEvent, d: Doc) {
    e.preventDefault()
    const closeAll = async (list: Doc[]) => { for (const x of list) await app.close(x) }
    app.menu = {
      x: e.clientX, y: e.clientY,
      items: [
        { label: '关闭', keys: 'Ctrl W', run: () => void app.close(d) },
        { label: '关闭其他标签', run: () => void closeAll(app.docs.filter((x) => x !== d)) },
        '-',
        { label: '在资源管理器中显示', disabled: !d.path, run: () => void app.try(() => call('reveal', { path: d.path! })) },
      ],
    }
  }
</script>

<div class="tabs no-print" role="tablist">
  {#each app.docs as d (d.id)}
    <div class="tab" class:on={d === app.active} animate:flip={{ duration: 220 }}>
      <button class="x" aria-label="关闭 {d.name}" onclick={() => void app.close(d)}>{#if d.dirty && !app.autosaves(d)}<i></i>{/if}<X size={12} strokeWidth={2.4} /></button>
      <button class="label truncate" role="tab" aria-selected={d === app.active} title={d.path ?? '尚未保存'} onclick={() => app.activate(d)} onauxclick={(e) => e.button === 1 && void app.close(d)} oncontextmenu={(e) => menu(e, d)}>{d.name}</button>
    </div>
  {/each}
</div>

<style>
  .tabs { display: flex; gap: 4px; flex: none; margin: 2px 14px 6px; padding: 3px; border-radius: 13px; background: var(--fill); overflow-x: auto; }
  .tabs::-webkit-scrollbar { display: none; }
  .tab { position: relative; display: flex; flex: 1 1 0; min-width: 96px; height: 27px; border-radius: 10px; color: var(--text-2); transition: background 0.15s; }
  .tab:hover { background: var(--fill); }
  .tab.on { background: var(--card); color: var(--text); font-weight: 600; box-shadow: var(--shadow-1); }
  .label { flex: 1; padding: 0 26px; font-size: 12.5px; text-align: center; border-radius: 10px; }
  .x { position: absolute; left: 5px; top: 5px; display: grid; place-items: center; width: 17px; height: 17px; border-radius: 6px; color: var(--text-2); }
  .x :global(svg) { opacity: 0; }
  .x:hover { background: var(--fill-2); }
  .tab:hover .x :global(svg), .x:focus-visible :global(svg) { opacity: 1; }
  .x i { position: absolute; width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); }
  .tab:hover .x i { display: none; }
</style>
