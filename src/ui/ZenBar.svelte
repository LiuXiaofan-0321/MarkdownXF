<script lang="ts">
  import BookOpen from '@lucide/svelte/icons/book-open'
  import Minimize from '@lucide/svelte/icons/minimize-2'
  import PenLine from '@lucide/svelte/icons/pen-line'
  import { onMount } from 'svelte'
  import { mobile } from '../lib/api'
  import { app } from '../lib/app.svelte'

  // 鼠标一动就出现，停下来写字时自己退开。触屏上一直淡淡地留着
  let awake = $state(true)
  onMount(() => {
    let t = setTimeout(() => (awake = false), 3200)
    let x = 0
    let y = 0
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) < 4) return
      x = e.clientX
      y = e.clientY
      awake = true
      clearTimeout(t)
      t = setTimeout(() => (awake = false), 2200)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerdown', move)
    return () => {
      clearTimeout(t)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerdown', move)
    }
  })
  const read = $derived(app.mode === 'read')
</script>

<div class="zen-bar glass" class:awake class:mobile>
  <button title={read ? '编辑 Ctrl+E' : '阅读 Ctrl+E'} aria-label={read ? '编辑' : '阅读'} onclick={() => (app.mode = read ? 'edit' : 'read')}>{#if read}<PenLine size={16} />{:else}<BookOpen size={16} />{/if}</button>
  <i></i>
  <button class="exit" aria-label="退出专注" onclick={() => void app.setZen(false)}><Minimize size={15} />退出专注{#if !mobile}<kbd>Esc</kbd>{/if}</button>
</div>

<style>
  .zen-bar { position: fixed; top: calc(16px + env(safe-area-inset-top)); right: 18px; z-index: 30; display: flex; align-items: center; height: 38px; padding: 4px; border-radius: 19px; opacity: 0; transform: translateY(-6px); transition: opacity 0.3s, transform 0.4s var(--spring); }
  .awake, .zen-bar:hover, .zen-bar:focus-within, .mobile { opacity: 1; transform: none; }
  .mobile:not(.awake) { opacity: 0.45; }
  button { display: flex; align-items: center; gap: 7px; height: 30px; padding: 0 10px; border-radius: 15px; color: var(--text-2); font-weight: 500; }
  button:hover { background: var(--fill-2); color: var(--text); }
  i { width: 1px; height: 16px; margin: 0 3px; background: var(--line); }
</style>
