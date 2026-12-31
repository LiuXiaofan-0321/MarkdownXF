<script lang="ts">
  import FileCode from '@lucide/svelte/icons/file-code'
  import FileText from '@lucide/svelte/icons/file-text'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import { call, mobile } from '../lib/api'
  import { app, type Doc } from '../lib/app.svelte'
  import { compose, exportFile, settled, type Page } from '../lib/export'
  import { MARGINS, PAPERS, THEMES, type ExportOptions } from '../lib/themes'
  import Sheet from './Sheet.svelte'
  import Switch from './Switch.svelte'

  let { doc }: { doc: Doc } = $props()
  const o = app.settings.export
  let page = $state.raw<Page | null>(null)
  let frame = $state<HTMLIFrameElement>()
  let width = $state(0)
  let height = $state(0)
  let shown = $state(false)
  let error = $state('')
  let busy = $state(false)
  let ticket = 0

  const scale = $derived(page && width ? Math.min(1, (width - 48) / page.width) : 1)
  /** 预览里至少显示一整张纸 */
  const tall = $derived(Math.max(height, page?.paper && o.paper !== 'long' ? (page.paper.height * 96) / 25.4 : 400))

  $effect(() => {
    const now = $state.snapshot(o) as ExportOptions
    const mine = ++ticket
    // 连续拖动字号时只算最后一次
    const t = setTimeout(async () => {
      try {
        const p = await compose(doc, now, 'preview')
        if (mine !== ticket) return
        error = ''
        page = p
      } catch (e) {
        if (mine === ticket) error = String((e as Error)?.message ?? e)
      }
    }, page ? 60 : 0)
    return () => clearTimeout(t)
  })
  async function ready() {
    if (!frame) return
    const quick = frame.contentDocument?.body.getBoundingClientRect().height ?? 0
    height = Math.ceil(quick)
    shown = true
    height = (await settled(frame)) || height
  }
  onMount(() => {
    // 换一篇或关掉文稿时面板自动收起
    return () => void ticket++
  })

  async function save() {
    busy = true
    await app.try(async () => {
      const path = await exportFile(doc, $state.snapshot(o) as ExportOptions)
      if (!path) return
      app.sheet = null
      if (mobile) app.say('已导出')
      else app.say(`已导出 ${o.format === 'pdf' ? 'PDF' : 'HTML'}`, '打开', () => void app.try(() => call('show_export', { open: true })))
    })
    busy = false
  }
</script>

{#snippet choice(label: string, list: [string, string][], value: string, set: (v: string) => void)}
  <div class="line"><span class="grow">{label}</span><div class="choice" role="radiogroup" aria-label={label}>
    {#each list as [id, name] (id)}<button role="radio" aria-checked={value === id} class:on={value === id} onclick={() => set(id)}>{name}</button>{/each}
  </div></div>
{/snippet}

<Sheet title="导出" width={1080} height={760} close={() => !busy && (app.sheet = null)}>
  <div class="export">
    <div class="stage" bind:clientWidth={width}>
      {#if error}<p class="error">预览没能生成：{error}</p>{/if}
      {#if page}
        <div class="leaf" class:shown style:width="{page.width * scale}px" style:height="{tall * scale}px">
          <iframe bind:this={frame} title="导出预览" sandbox="allow-same-origin" srcdoc={page.html} tabindex="-1" onload={() => void ready()} style:width="{page.width}px" style:height="{tall}px" style:transform="scale({scale})"></iframe>
        </div>
        {#if page.paper && o.paper !== 'long'}<small>预览连续显示，导出后按 {PAPERS[o.paper][0]} 自动分页</small>{/if}
      {:else if !error}<div class="wait"><LoaderCircle size={22} /></div>{/if}
    </div>
    <div class="side">
      <div class="scroll">
        <h2>导出</h2>
        <div class="format" role="radiogroup" aria-label="格式">
          <button role="radio" aria-checked={o.format === 'pdf'} class:on={o.format === 'pdf'} onclick={() => (o.format = 'pdf')}><FileText size={16} />PDF</button>
          <button role="radio" aria-checked={o.format === 'html'} class:on={o.format === 'html'} onclick={() => (o.format = 'html')}><FileCode size={16} />HTML</button>
        </div>
        <h3>风格</h3>
        <div class="themes" role="radiogroup" aria-label="风格">
          {#each THEMES as t (t.id)}
            <button role="radio" aria-checked={o.theme === t.id} class:on={o.theme === t.id} title={t.hint} data-theme-id={t.id} onclick={() => (o.theme = t.id)}>
              <span class="mini {t.id}" style="--b:{t.bg};--s:{t.soft};--f:{t.fg};--m:{t.muted};--l:{t.line};--a:{t.accent}" class:serif={t.font === 'serif'}>
                <b>Aa</b><i></i><i></i><i class="short"></i><u></u>
              </span>
              {t.name}
            </button>
          {/each}
        </div>
        <h3>版面</h3>
        <div class="group">
          {#if o.format === 'pdf'}
            {@render choice('纸张', Object.entries(PAPERS).map(([k, v]) => [k, v[0]]), o.paper, (v) => (o.paper = v as typeof o.paper))}
            {@render choice('页边距', Object.entries(MARGINS).map(([k, v]) => [k, v[0]]), o.margin, (v) => (o.margin = v as typeof o.margin))}
          {/if}
          <label class="line"><span class="grow">字号</span><input type="range" min="0.8" max="1.3" step="0.05" bind:value={o.scale} style:--p="{((o.scale - 0.8) / 0.5) * 100}%" aria-label="字号" /><output>{Math.round(o.scale * 100)}%</output></label>
          <div class="line"><span class="grow">目录</span><Switch bind:checked={o.toc} label="目录" /></div>
          {#if o.format === 'pdf'}
            {#if o.paper !== 'long'}<div class="line"><span class="grow">页眉与页码</span><Switch bind:checked={o.furniture} label="页眉与页码" /></div>{/if}
            <div class="line"><span class="grow">下载网络图片</span><Switch bind:checked={o.remote} label="下载网络图片" /></div>
          {/if}
        </div>
        <p class="hint">{THEMES.find((t) => t.id === o.theme)?.hint}。{o.format === 'pdf' ? (o.paper === 'long' ? '整篇排在一张长页上，适合手机阅读。' : '文字可以选取和搜索，标题会成为书签。') : '图片、字体和公式都包含在一个文件里。'}</p>
      </div>
      <footer><button class="btn primary big" disabled={busy || !page} onclick={save}>{busy ? '正在导出…' : `导出 ${o.format === 'pdf' ? 'PDF' : 'HTML'}`}</button></footer>
    </div>
  </div>
</Sheet>

<style>
  .export { display: flex; flex: 1; min-width: 0; }
  .stage { position: relative; flex: 1; min-width: 0; padding: 24px; overflow: auto; background: color-mix(in srgb, var(--text) 9%, var(--bg)); text-align: center; }
  .leaf { margin: 0 auto; border-radius: 3px; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14), 0 12px 36px rgba(0, 0, 0, 0.16); overflow: hidden; opacity: 0; transition: opacity 0.2s; }
  .leaf.shown { opacity: 1; }
  iframe { display: block; border: 0; transform-origin: 0 0; pointer-events: none; }
  .stage small { display: block; margin-top: 14px; color: var(--text-2); font-size: 12px; }
  .wait { display: grid; place-items: center; height: 100%; color: var(--text-3); }
  .wait :global(svg) { animation: turn 0.9s linear infinite; }
  @keyframes turn { to { transform: rotate(1turn); } }
  .error { color: var(--red); user-select: text; }
  .side { display: flex; flex-direction: column; flex: none; width: 334px; }
  .scroll { flex: 1; min-height: 0; padding: 20px 20px 8px; overflow-y: auto; }
  h2 { margin-bottom: 14px; font-size: 19px; font-weight: 700; letter-spacing: -0.01em; }
  h3 { margin: 18px 0 8px 2px; color: var(--text-2); font-size: 12px; font-weight: 600; }
  .format { display: flex; padding: 3px; border-radius: 12px; background: var(--fill-2); }
  .format button { display: flex; align-items: center; justify-content: center; flex: 1; gap: 7px; height: 32px; border-radius: 9.5px; color: var(--text-2); font-weight: 600; }
  .format .on { background: var(--card); color: var(--text); box-shadow: var(--shadow-1); }
  .themes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px 10px; }
  .themes button { display: grid; justify-items: center; gap: 6px; color: var(--text-2); font-size: 12px; }
  .themes .on { color: var(--text); font-weight: 600; }
  .mini { position: relative; display: flex; flex-direction: column; gap: 5px; width: 100%; height: 88px; padding: 10px 11px; border-radius: 9px; background: var(--b); box-shadow: 0 0 0 1px var(--line); text-align: left; overflow: hidden; transition: box-shadow 0.18s; }
  .on .mini { box-shadow: 0 0 0 3px var(--accent); }
  .mini b { color: var(--f); font: 700 17px/1.15 var(--font-ui); letter-spacing: -0.03em; }
  .mini.serif b { font-family: var(--font-serif); }
  .mini i { height: 3px; border-radius: 1.5px; background: var(--m); opacity: 0.5; } .mini .short { width: 62%; }
  .mini u { position: absolute; left: 11px; right: 11px; bottom: 10px; height: 17px; border-radius: 4px; background: var(--s); box-shadow: inset 3px 0 0 var(--a); }
  .mini.github b, .mini.github-dark b { padding-bottom: 3px; border-bottom: 1px solid var(--l); }
  .mini.paper b { text-align: center; } .mini.paper u { background: none; border-radius: 0; box-shadow: inset 0 1.4px 0 var(--f), inset 0 -1.4px 0 var(--f); }
  .mini.magazine b { font-size: 21px; color: var(--a); } .mini.newsprint b { text-align: center; border-bottom: 1.5px solid var(--f); border-top: 3px double var(--f); }
  .mini.report b { margin: -10px -11px 2px; padding: 7px 11px; background: linear-gradient(120deg, #12264f, #1f56c5); color: #fff; }
  .mini.orange b { align-self: flex-start; padding: 1px 7px; border-radius: 5px 5px 0 0; background: var(--a); color: #fff; font-size: 14px; }
  .mini.night b { width: fit-content; padding-bottom: 3px; background: linear-gradient(95deg, #7aa2ff, #c79bff 55%, #ff9ec7) 0 100% / 100% 2.5px no-repeat; color: #fff; }
  .group { border-radius: 14px; background: var(--fill); }
  .line { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 6px 12px; }
  .line + .line { border-top: 0.5px solid var(--line); }
  .choice { display: flex; padding: 2px; border-radius: 9px; background: var(--fill-2); }
  .choice button { padding: 3px 9px; border-radius: 7px; font-size: 12.5px; }
  .choice .on { background: var(--card); box-shadow: var(--shadow-1); font-weight: 600; }
  output { width: 40px; color: var(--text-2); text-align: right; font-variant-numeric: tabular-nums; }
  input[type='range'] { appearance: none; width: 120px; height: 20px; background: none; }
  input[type='range']::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--accent) var(--p), var(--fill-2) var(--p)); }
  input[type='range']::-webkit-slider-thumb { appearance: none; width: 18px; height: 18px; margin-top: -7px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.2); }
  .hint { margin: 12px 4px 8px; color: var(--text-3); font-size: 12px; line-height: 1.6; }
  footer { padding: 12px 20px calc(18px + env(safe-area-inset-bottom)); }
  footer .big { width: 100%; }
  @media (max-width: 760px) {
    .export { flex-direction: column; } .stage { flex: 1 1 42%; padding: 16px; } .side { flex: 1 1 58%; width: auto; min-height: 0; }
    .themes { display: flex; overflow-x: auto; padding: 4px; margin: -4px; } .themes button { flex: 0 0 92px; }
  }
</style>
