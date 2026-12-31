<script lang="ts">
  import { call } from '../lib/api'
  import { app } from '../lib/app.svelte'
  import { compare } from '../lib/diff'
  import { stem } from '../lib/util'
  import Sheet from './Sheet.svelte'

  const files = $derived(app.sync?.conflicts ?? [])
  let current = $state<string | null>(null)
  let data = $state.raw<{ local: string; remote: string } | null>(null)
  let merging = $state(false)
  let merged = $state('')
  let busy = $state(false)

  $effect(() => {
    if (current && files.includes(current)) return
    const next = files[0] ?? null
    if (!next) return void (app.sheet = null)
    void open(next)
  })
  async function open(rel: string) {
    current = rel
    data = null
    merging = false
    await app.try(async () => {
      const v = await call('sync_versions', { rel })
      if (current === rel) data = v
    })
  }
  async function resolve(choice: string) {
    busy = true
    await app.try(async () => {
      await app.flush()
      await call('sync_resolve', { rel: current!, choice, text: choice === 'merged' ? merged : null })
      await app.refreshSync()
      if (!app.sync?.conflicts.length) {
        app.say('已处理，正在同步')
        void app.syncNow(true)
      }
    })
    busy = false
  }
  function merge() {
    // 两边不同的段落都放进来，删掉不要的即可
    merged = compare(data!.local, data!.remote).map((r) => r.text).join('\n')
    merging = true
  }
  const rows = $derived(data ? compare(data.local, data.remote) : [])
</script>

<Sheet title="处理同步冲突" width={900} height={620} close={() => (app.sheet = null)}>
  <section>
    <header>
      <h2>{current ? `「${stem(current)}」两端都改了同一处` : ''}</h2>
      <p>选好之前，两份内容都不会丢。</p>
      {#if files.length > 1}<div class="files">{#each files as f (f)}<button class:on={f === current} onclick={() => void open(f)}>{stem(f)}</button>{/each}</div>{/if}
    </header>
    {#if merging}
      <textarea bind:value={merged} spellcheck="false" aria-label="合并结果"></textarea>
    {:else}
      <div class="sides">
        <div><h4>这台电脑</h4><div class="text">{#each rows.filter((r) => r.kind !== 'add') as r, i (i)}<div class:mine={r.kind === 'del'}>{r.text || ' '}</div>{/each}</div></div>
        <div><h4>GitHub</h4><div class="text">{#each rows.filter((r) => r.kind !== 'del') as r, i (i)}<div class:theirs={r.kind === 'add'}>{r.text || ' '}</div>{/each}</div></div>
      </div>
    {/if}
    <footer>
      {#if merging}
        <button class="btn" onclick={() => (merging = false)}>返回</button><span class="grow"></span>
        <button class="btn primary" disabled={busy} onclick={() => void resolve('merged')}>使用合并结果</button>
      {:else}
        <button class="btn" disabled={busy || !data} onclick={merge}>手动合并</button><span class="grow"></span>
        <button class="btn" disabled={busy || !data} onclick={() => void resolve('local')}>用这台电脑的</button>
        <button class="btn" disabled={busy || !data} onclick={() => void resolve('remote')}>用 GitHub 的</button>
        <button class="btn primary" disabled={busy || !data} onclick={() => void resolve('both')}>两份都保留</button>
      {/if}
    </footer>
  </section>
</Sheet>

<style>
  section { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  header { padding: 22px 60px 12px 26px; }
  h2 { font-size: 18px; }
  header p { margin-top: 3px; color: var(--text-2); }
  .files { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
  .files button { padding: 4px 12px; border-radius: 12px; background: var(--fill); }
  .files .on { background: var(--accent); color: #fff; }
  .sides { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; flex: 1; min-height: 0; padding: 0 26px 14px; }
  .sides > div { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-radius: 14px; background: var(--fill); }
  h4 { margin: 0; padding: 11px 16px 6px; color: var(--text-2); font-size: 12px; }
  .text { flex: 1; padding: 0 8px 12px; overflow-y: auto; user-select: text; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
  .text div { padding: 0 8px; border-radius: 6px; }
  .mine { background: color-mix(in srgb, var(--accent) 17%, transparent); }
  .theirs { background: color-mix(in srgb, var(--orange) 20%, transparent); }
  textarea { flex: 1; margin: 0 26px 14px; padding: 14px 16px; border: 0; border-radius: 14px; background: var(--fill); resize: none; line-height: 1.75; font-size: 14px; }
  textarea:focus { outline: 2.5px solid color-mix(in srgb, var(--accent) 45%, transparent); }
  footer { display: flex; gap: 8px; padding: 14px 26px; border-top: 0.5px solid var(--line); }
</style>
