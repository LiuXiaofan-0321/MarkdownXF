<script lang="ts">
  import { app } from '../lib/app.svelte'
  const tips = [['Ctrl N', '新建笔记'], ['Ctrl O', '打开文件'], ['Ctrl K', '搜索']]
</script>

<div class="empty">
  <h2>没有打开的文稿</h2>
  <dl>{#each tips as [k, t] (k)}<dt><kbd>{k}</kbd></dt><dd>{t}</dd>{/each}</dl>
  <button class="btn primary" onclick={() => void app.create()}>新建笔记</button>
</div>

<style>
  .empty { flex: 1; display: grid; align-content: center; justify-items: center; gap: 18px; padding-bottom: 8vh; }
  h2 { font-size: 19px; font-weight: 600; color: var(--text-2); }
  dl { display: grid; grid-template-columns: auto auto; gap: 9px 14px; margin: 0; color: var(--text-2); }
  dt { text-align: right; } dd { margin: 0; }
  kbd { padding: 3px 8px; border-radius: 7px; background: var(--fill); }
</style>
