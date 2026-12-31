<script lang="ts">
  import { app } from '../lib/app.svelte'
  import { countWords } from '../lib/util'

  let words = $state(0)
  $effect(() => {
    const doc = app.active
    void doc?.rev
    const t = setTimeout(() => (words = doc ? countWords(doc.text) : 0), 200)
    return () => clearTimeout(t)
  })
  const saved = $derived.by(() => {
    const d = app.active
    if (!d) return ''
    if (!d.path) return d.dirty ? '尚未保存 · 已留草稿' : '新文稿'
    if (d.banner) return '等待处理'
    if (d.dirty) return app.autosaves(d) ? '正在保存…' : '有未保存的修改'
    return '已保存'
  })
</script>

{#if app.active}
  {@const f = app.active.format}
  <footer class="no-print">
    <span role="status">{saved}</span>
    <span class="grow"></span>
    {#if app.selected}<span>已选 {app.selected}</span>{/if}
    <span>{words.toLocaleString()} 字</span>
    {#if words > 400}<span>约 {Math.ceil(words / 400)} 分钟</span>{/if}
    {#if f.encoding !== 'UTF-8' || f.bom || f.eol === '\r\n'}<span title="保存时保持原有编码和换行">{f.encoding}{f.bom && f.encoding === 'UTF-8' ? ' BOM' : ''}{f.eol === '\r\n' ? ' · CRLF' : ''}</span>{/if}
  </footer>
{/if}

<style>
  footer { display: flex; align-items: center; gap: 14px; flex: none; height: 28px; padding: 0 20px 4px; color: var(--text-3); font-size: 11.5px; font-variant-numeric: tabular-nums; }
</style>
