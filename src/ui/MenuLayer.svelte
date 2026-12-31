<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import { app, type Menu, type MenuItem } from '../lib/app.svelte'

  const menu = app.menu!
  let box: HTMLElement
  let pos = $state({ x: menu.x, y: menu.y })
  let sub = $state<{ item: MenuItem; x: number; y: number } | null>(null)
  const close = () => (app.menu = null)

  $effect(() => {
    const before = document.activeElement as HTMLElement | null
    const { offsetWidth: w, offsetHeight: h } = box
    const x = menu.anchor === 'right' ? menu.x - w : menu.x
    pos = { x: Math.max(8, Math.min(x, innerWidth - w - 8)), y: Math.max(8, Math.min(menu.y, innerHeight - h - 8)) }
    box.focus()
    return () => before?.focus?.()
  })
  function pick(i: MenuItem) {
    if (i.disabled || i.items) return
    close()
    // 等焦点还给编辑器后再执行
    setTimeout(() => i.run?.())
  }
  function hover(e: Event, i: MenuItem) {
    if (!i.items) return void (sub = null)
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const right = r.right + 216 < innerWidth
    sub = { item: i, x: right ? r.right + 2 : r.left - 214, y: Math.min(r.top - 5, innerHeight - Math.min(340, i.items.length * 30 + 12) - 8) }
  }
  function key(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Escape') return close()
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const list = [...box.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    list[(list.indexOf(document.activeElement as HTMLButtonElement) + d + list.length) % list.length]?.focus()
  }
</script>

{#snippet body(items: Menu, nested: boolean)}
  {#each items as i, n (n)}
    {#if i === '-'}<hr />
    {:else}
      <button role="menuitem" class:danger={i.danger} disabled={i.disabled} onclick={() => pick(i)} onpointerenter={(e) => !nested && hover(e, i)} onfocus={(e) => !nested && hover(e, i)}>
        <span class="ico">{#if i.checked}<Check size={14} strokeWidth={2.4} />{:else if i.icon}<i.icon size={15} />{/if}</span>
        <span class="grow truncate">{i.label}</span>
        {#if i.items}<ChevronRight size={13} />{:else if i.keys}<kbd>{i.keys}</kbd>{/if}
      </button>
    {/if}
  {/each}
{/snippet}

<div class="layer no-print" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && close()} oncontextmenu={(e) => { e.preventDefault(); close() }}>
  <div class="menu glass" class:right={menu.anchor} role="menu" tabindex="-1" bind:this={box} style:left="{pos.x}px" style:top="{pos.y}px" onkeydown={key}>{@render body(menu.items, false)}</div>
  {#if sub}<div class="menu glass nested" role="menu" tabindex="-1" style:left="{sub.x}px" style:top="{sub.y}px">{@render body(sub.item.items!, true)}</div>{/if}
</div>

<style>
  .layer { position: fixed; inset: 0; z-index: 80; }
  .menu { position: absolute; min-width: 212px; max-width: 320px; padding: 5px; border-radius: 14px; animation: open 0.2s var(--spring); transform-origin: 0 0; }
  .menu.right { transform-origin: 100% 0; }
  .menu:focus-visible { outline: none; }
  .nested { width: 212px; max-height: 340px; overflow-y: auto; }
  @keyframes open { from { opacity: 0; transform: scale(0.93); } }
  button { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 10px 0 7px; border-radius: 9px; text-align: left; }
  button:hover:not(:disabled), button:focus { background: var(--accent); color: #fff; outline: none; }
  button:hover:not(:disabled) kbd, button:focus kbd { color: rgba(255, 255, 255, 0.8); }
  .danger { color: var(--red); }
  .danger:hover:not(:disabled), .danger:focus { background: var(--red); }
  .ico { display: grid; place-items: center; width: 18px; }
  hr { height: 1px; margin: 5px 10px; border: 0; background: var(--line); }
</style>
