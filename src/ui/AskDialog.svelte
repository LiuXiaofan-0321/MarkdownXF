<script lang="ts">
  import { fade } from 'svelte/transition'
  import type { Ask } from '../lib/app.svelte'

  let { ask }: { ask: Ask } = $props()
  // svelte-ignore state_referenced_locally
  let value = $state(ask.input ?? '')
  const hasInput = $derived(ask.input !== undefined)
  let box: HTMLElement
  $effect(() => {
    const before = document.activeElement as HTMLElement | null
    const input = box.querySelector('input')
    if (input) input.focus(), input.select()
    else box.querySelector<HTMLElement>('.main-action')?.focus()
    return () => before?.focus?.()
  })
  const ok = () => (!hasInput || value.trim()) && ask.done(value)
  function key(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === 'Escape') ask.done(null)
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
      // 关闭后焦点会回到原来的按钮，不能让同一次回车再触发它
      e.preventDefault()
      ok()
    }
    if (e.key === 'Tab') {
      const list = [...box.querySelectorAll<HTMLElement>('button, input')]
      e.preventDefault()
      list[(list.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus()
    }
  }
</script>

<div class="scrim no-print" in:fade={{ duration: 120 }}>
  <div class="ask glass" role="alertdialog" aria-modal="true" aria-label={ask.title} tabindex="-1" bind:this={box} onkeydown={key}>
    <h3>{ask.title}</h3>
    {#if ask.body}<p>{ask.body}</p>{/if}
    {#if hasInput}<input class="field" bind:value placeholder={ask.placeholder} maxlength="80" spellcheck="false" aria-label={ask.title} />{/if}
    <div class="buttons">
      {#if ask.extra}<button class="btn text-danger" onclick={() => ask.done(false)}>{ask.extra}</button><span class="grow"></span>{/if}
      <button class="btn" onclick={() => ask.done(null)}>取消</button>
      <button class="btn main-action {ask.danger ? 'danger' : 'primary'}" disabled={hasInput && !value.trim()} onclick={ok}>{ask.ok}</button>
    </div>
  </div>
</div>

<style>
  .scrim { z-index: 95; }
  .ask { width: 340px; max-width: calc(100vw - 32px); padding: 22px; border-radius: 20px; animation: up 0.34s var(--spring); }
  @keyframes up { from { transform: scale(0.94); opacity: 0; } }
  h3 { font-size: 15px; font-weight: 700; }
  p { margin-top: 6px; color: var(--text-2); line-height: 1.6; }
  .field { margin-top: 14px; }
  .buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
  .buttons .btn { min-width: 74px; }
</style>
