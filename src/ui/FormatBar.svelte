<script lang="ts">
  import Bold from '@lucide/svelte/icons/bold'
  import Code from '@lucide/svelte/icons/code'
  import Heading from '@lucide/svelte/icons/heading'
  import Image from '@lucide/svelte/icons/image'
  import Italic from '@lucide/svelte/icons/italic'
  import KeyboardOff from '@lucide/svelte/icons/keyboard-off'
  import Link from '@lucide/svelte/icons/link'
  import List from '@lucide/svelte/icons/list'
  import ListChecks from '@lucide/svelte/icons/list-checks'
  import Quote from '@lucide/svelte/icons/text-quote'
  import Undo from '@lucide/svelte/icons/undo-2'
  import { undo } from '@codemirror/commands'
  import type { EditorView } from '@codemirror/view'
  import { onMount } from 'svelte'
  import { app } from '../lib/app.svelte'
  import { link, setLines, wrap } from '../editor/commands'

  let open = $state(false)
  let bottom = $state(0)
  let picker: HTMLInputElement
  let level = 0
  // 键盘弹出时可视区域变矮，工具条贴在键盘上沿
  onMount(() => {
    const v = window.visualViewport
    const fit = () => {
      bottom = v ? Math.max(0, window.innerHeight - v.height - v.offsetTop) : 0
      document.documentElement.style.setProperty('--keyboard', `${bottom}px`)
    }
    const focus = () => setTimeout(() => (open = !!app.editor?.hasFocus))
    v?.addEventListener('resize', fit)
    v?.addEventListener('scroll', fit)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', focus)
    return () => {
      v?.removeEventListener('resize', fit)
      v?.removeEventListener('scroll', fit)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', focus)
      document.documentElement.style.removeProperty('--keyboard')
    }
  })
  const items: [string, typeof Bold, (v: EditorView) => unknown][] = [
    ['撤销', Undo, (v) => undo(v)],
    ['标题', Heading, (v) => setLines(v, (['h1', 'h2', 'h3'] as const)[level++ % 3]!)],
    ['粗体', Bold, (v) => wrap(v, '**')],
    ['斜体', Italic, (v) => wrap(v, '*')],
    ['任务', ListChecks, (v) => setLines(v, 'task')],
    ['列表', List, (v) => setLines(v, 'bullet')],
    ['引用', Quote, (v) => setLines(v, 'quote')],
    ['代码', Code, (v) => wrap(v, '`')],
    ['链接', Link, (v) => link(v)],
    ['图片', Image, () => picker.click()],
  ]
</script>

<input bind:this={picker} type="file" accept="image/*" multiple hidden onchange={() => { void app.insertFiles([...(picker.files ?? [])]); picker.value = '' }} />
{#if open}
  <div class="bar glass" style:bottom="{bottom}px">
    <div class="items">
      {#each items as [label, Icon, act] (label)}<button aria-label={label} onpointerdown={(e) => e.preventDefault()} onclick={() => app.editor && act(app.editor)}><Icon size={20} /></button>{/each}
    </div>
    <button class="done" aria-label="收起键盘" onpointerdown={(e) => e.preventDefault()} onclick={() => app.editor?.contentDOM.blur()}><KeyboardOff size={20} /></button>
  </div>
{/if}

<style>
  .bar { position: fixed; left: 0; right: 0; z-index: 20; display: flex; height: 46px; border-top: 0.5px solid var(--line); box-shadow: none; }
  .items { display: flex; flex: 1; min-width: 0; padding: 0 6px; overflow-x: auto; }
  .items::-webkit-scrollbar { display: none; }
  button { display: grid; place-items: center; flex: none; width: 44px; height: 46px; color: var(--text); }
  button:active { color: var(--accent-text); }
  .done { width: 52px; border-left: 0.5px solid var(--line); color: var(--accent-text); }
</style>
