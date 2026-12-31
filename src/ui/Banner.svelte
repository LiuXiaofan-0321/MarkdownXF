<script lang="ts">
  import { slide } from 'svelte/transition'
  import { app } from '../lib/app.svelte'
  const doc = $derived(app.active)
</script>

{#if doc?.banner === 'changed'}
  <div class="banner" transition:slide={{ duration: 220 }} role="alert">
    <span class="grow">这个文件被其他程序改过，和你未保存的修改不一致。</span>
    <button class="btn plain" onclick={() => void app.reload(doc)}>用磁盘上的</button>
    <button class="btn plain" onclick={() => void app.saveAs(doc)}>另存一份</button>
    <button class="btn plain" onclick={() => void app.save(doc, true)}>用我的覆盖</button>
  </div>
{:else if doc?.banner === 'missing'}
  <div class="banner" transition:slide={{ duration: 220 }} role="alert">
    <span class="grow">原文件已被移动或删除，内容还在这里。</span>
    <button class="btn plain" onclick={() => void app.save(doc, true)}>存回原处</button>
    <button class="btn plain" onclick={() => void app.saveAs(doc)}>另存为</button>
  </div>
{:else if doc?.readonly}
  <div class="banner calm" role="note"><span class="grow">只读文件</span><button class="btn plain" onclick={() => void app.saveAs(doc)}>保存副本并编辑</button></div>
{/if}

<style>
  .banner { display: flex; align-items: center; flex-wrap: wrap; flex: none; margin: 2px 14px 6px; padding: 5px 8px 5px 16px; border-radius: 13px; background: color-mix(in srgb, var(--orange) 13%, transparent); }
  .calm { background: var(--fill); color: var(--text-2); }
  .grow { min-width: 220px; }
</style>
