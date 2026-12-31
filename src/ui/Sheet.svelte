<script lang="ts">
  import X from '@lucide/svelte/icons/x'
  import type { Snippet } from 'svelte'
  import { fade } from 'svelte/transition'

  let { title, width = 720, height = 560, close, children }: { title: string; width?: number; height?: number; close: () => void; children: Snippet } = $props()
  let dialog: HTMLElement
  $effect(() => {
    const before = document.activeElement as HTMLElement | null
    dialog.focus()
    return () => before?.focus?.()
  })
  function trap(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.isComposing) {
      e.stopPropagation()
      close()
    }
    if (e.key !== 'Tab') return
    const list = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, textarea')].filter((x) => x.offsetParent)
    const edge = e.shiftKey ? list[0] : list.at(-1)
    if (document.activeElement === edge || document.activeElement === dialog) {
      e.preventDefault()
      ;(e.shiftKey ? list.at(-1) : list[0])?.focus()
    }
  }
</script>

<div class="scrim no-print" role="presentation" in:fade={{ duration: 140 }} onpointerdown={(e) => e.target === e.currentTarget && close()}>
  <div class="sheet" bind:this={dialog} role="dialog" aria-modal="true" aria-label={title} tabindex="-1" style:width="{width}px" style:height="{height}px" onkeydown={trap}>
    {@render children()}
    <button class="icon-btn x" aria-label="关闭" onclick={close}><X size={16} strokeWidth={2.1} /></button>
  </div>
</div>

<style>
  .sheet { position: relative; display: flex; max-width: calc(100vw - 32px); max-height: calc(100vh - 48px); border-radius: 20px; background: var(--bg); box-shadow: var(--shadow-2); overflow: hidden; animation: up 0.42s var(--spring); }
  .sheet:focus-visible { outline: none; }
  @keyframes up { from { transform: translateY(26px) scale(0.965); opacity: 0; } }
  .x { position: absolute; top: 12px; right: 12px; width: 30px; border-radius: 50%; background: var(--fill); }
</style>
