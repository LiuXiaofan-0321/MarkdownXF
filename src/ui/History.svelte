<script lang="ts">
  import { call, type Version } from '../lib/api'
  import { app, type Doc } from '../lib/app.svelte'
  import { compare } from '../lib/diff'
  import { when } from '../lib/util'
  import Sheet from './Sheet.svelte'

  let { doc }: { doc: Doc } = $props()
  let list = $state.raw<Version[] | null>(null)
  let current = $state.raw<Version | null>(null)
  let text = $state<string | null>(null)
  const rows = $derived(text === null ? [] : compare(doc.text, text))

  $effect(() => {
    void app.try(async () => {
      list = await call('versions', { path: doc.path! })
      if (list[0]) await pick(list[0])
    })
  })
  async function pick(v: Version) {
    current = v
    await app.try(async () => {
      const t = await call('read_version', { path: doc.path!, id: v.id })
      if (current === v) text = t
    })
  }
  function restore() {
    app.replace(doc, text!)
    app.sheet = null
    app.say('已恢复这个版本，可以撤销')
  }
  const stamp = (t: number) => {
    const time = new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    return when(t) === time ? `今天 ${time}` : `${when(t)} ${time}`
  }
</script>

<Sheet title="版本历史" width={860} height={600} close={() => (app.sheet = null)}>
  <nav>
    <h2>版本历史</h2>
    {#each list ?? [] as v (v.id)}
      <button class:on={v === current} onclick={() => void pick(v)}>{stamp(v.time)}<small>{v.size < 1024 ? `${v.size} 字节` : `${(v.size / 1024).toFixed(1)} KB`}</small></button>
    {/each}
    {#if list && !list.length}<p>修改并保存后，旧版本会留在这里。</p>{/if}
  </nav>
  <section>
    <header><span class="grow">{current ? '与当前内容比较' : ''}</span></header>
    <div class="diff">
      {#each rows as r, i (i)}<div class={r.kind}>{r.text || ' '}</div>{/each}
      {#if text !== null && rows.every((r) => r.kind === 'same')}<p class="same-note">和当前内容一致。</p>{/if}
    </div>
    <footer><button class="btn primary" disabled={text === null || text === doc.text || doc.readonly} onclick={restore}>恢复这个版本</button></footer>
  </section>
</Sheet>

<style>
  nav { flex: none; width: 200px; padding: 18px 10px; background: var(--side); overflow-y: auto; }
  h2 { padding: 0 9px 10px; font-size: 16px; }
  nav button { display: block; width: 100%; padding: 7px 10px; border-radius: 10px; text-align: left; }
  nav button:hover { background: var(--fill); }
  nav button.on { background: var(--accent); color: #fff; }
  small { display: block; opacity: 0.6; font-size: 11.5px; }
  nav p { padding: 0 9px; color: var(--text-3); line-height: 1.6; }
  section { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  header { height: 50px; padding: 19px 24px 0; color: var(--text-2); }
  .diff { flex: 1; padding: 6px 24px; overflow-y: auto; user-select: text; font-size: 13.5px; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
  .diff div { padding: 0 10px; border-radius: 5px; }
  .diff .add { background: color-mix(in srgb, var(--green) 16%, transparent); }
  .diff .del { background: color-mix(in srgb, var(--red) 12%, transparent); color: var(--text-2); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--red) 50%, transparent); }
  .same-note { color: var(--text-3); padding: 10px; }
  footer { display: flex; justify-content: flex-end; padding: 14px 24px; border-top: 0.5px solid var(--line); }
</style>
