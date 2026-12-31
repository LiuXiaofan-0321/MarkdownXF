<script lang="ts">
  import { app } from '../lib/app.svelte'
  import { outline } from '../lib/markdown'

  let items = $state.raw<ReturnType<typeof outline>>([])
  let top = $state(1)
  $effect(() => {
    const doc = app.active
    void doc?.rev
    const t = setTimeout(() => (items = doc ? outline(doc.text) : []), items.length ? 180 : 0)
    return () => clearTimeout(t)
  })
  // 当前章节跟随滚动位置
  $effect(() => {
    void [app.active, app.mode]
    const read = app.mode === 'read'
    const v = app.editor
    const el = read ? document.querySelector('.reader') : v?.scrollDOM
    if (!el || !v) return
    const update = () => {
      if (read) {
        const y = el.getBoundingClientRect().top + 90
        const h = [...el.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].findLast((x) => x.getBoundingClientRect().top <= y)
        top = Number(h?.dataset.line ?? 1)
      } else top = v.state.doc.lineAt(v.lineBlockAtHeight(el.scrollTop + 70).from).number
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    return () => el.removeEventListener('scroll', update)
  })
  const current = $derived(items.findLastIndex((h) => h.line <= top))
  const min = $derived(Math.min(...items.map((h) => h.level)))
</script>

<nav class="outline no-print" aria-label="大纲">
  <h4>大纲</h4>
  {#each items as h, i (h.line)}
    <button class:on={i === current} style:padding-left="{12 + (h.level - min) * 12}px" onclick={() => app.jump(h.line)}>{h.text}</button>
  {:else}
    <p>添加标题后，这里会出现目录。</p>
  {/each}
</nav>

<style>
  .outline { flex: none; width: 212px; padding: 26px 16px 40px 0; overflow-y: auto; animation: in 0.3s var(--spring); }
  @keyframes in { from { opacity: 0; transform: translateX(14px); } }
  h4 { margin: 0 0 6px; padding-left: 12px; color: var(--text-3); font-size: 11.5px; font-weight: 600; }
  button { display: block; width: 100%; padding: 4px 10px; border-radius: 8px; color: var(--text-2); font-size: 12.5px; line-height: 1.45; text-align: left; transition: background 0.15s, color 0.15s; }
  button:hover { background: var(--fill); color: var(--text); }
  button.on { color: var(--accent-text); font-weight: 600; }
  p { padding: 0 12px; color: var(--text-3); line-height: 1.6; }
</style>
