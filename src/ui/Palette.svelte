<script lang="ts">
  import Command from '@lucide/svelte/icons/command'
  import FileText from '@lucide/svelte/icons/file-text'
  import Search from '@lucide/svelte/icons/search'
  import { fade } from 'svelte/transition'
  import { call, type Hit } from '../lib/api'
  import { app } from '../lib/app.svelte'
  import { esc, parent, stem } from '../lib/util'

  interface Item { key: string; title: string; sub?: string; html?: string; aside?: string; command?: boolean; run: (tab: boolean) => void }
  let query = $state('')
  let index = $state(0)
  let hits = $state.raw<Hit[]>([])
  let input: HTMLInputElement
  let list = $state<HTMLElement>()
  let ticket = 0

  const commands: [string, string, string, () => void][] = [
    ['新建笔记', 'new xinjian', 'Ctrl N', () => void app.create()],
    ['打开文件', 'open dakai', 'Ctrl O', () => void app.openFiles()],
    ['打开文件夹', 'folder wenjianjia dakai', 'Ctrl Shift K', () => void app.openFolder()],
    ['导出 PDF', 'pdf export daochu', 'Ctrl P', () => app.exportAs('pdf')],
    ['导出 HTML', 'html export daochu', '', () => app.exportAs('html')],
    ['切换阅读视图', 'read yuedu', 'Ctrl E', () => (app.mode = app.mode === 'read' ? 'edit' : 'read')],
    ['切换分栏视图', 'split fenlan', 'Ctrl Shift E', () => (app.mode = app.mode === 'split' ? 'edit' : 'split')],
    ['显示或隐藏大纲', 'outline dagang', 'Ctrl Shift O', () => (app.outline = !app.outline)],
    ['切换深色与浅色', 'dark theme shense', '', () => (app.settings.theme = app.dark ? 'light' : 'dark')],
    ['专注模式', 'zen focus zhuanzhu', 'F11', () => void app.setZen(true)],
    ['关闭文稿', 'close guanbi', 'Ctrl W', () => void app.close()],
    ['打字机模式', 'typewriter daziji', '', () => (app.settings.typewriter = !app.settings.typewriter)],
    ['突出当前段落', 'focus dim zhuanzhu', '', () => (app.settings.dim = !app.settings.dim)],
    ['版本历史', 'history lishi', '', () => app.active?.path && (app.sheet = 'history')],
    ['立即同步', 'sync tongbu', '', () => (app.sync ? void app.syncNow() : ((app.settingsTab = 'sync'), (app.sheet = 'settings')))],
    ['更换笔记库文件夹', 'library bijiku', '', () => void app.chooseLibrary()],
    ['设置', 'settings shezhi', 'Ctrl ,', () => (app.sheet = 'settings')],
  ]
  function light(text: string, q: string) {
    const terms = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (!terms.length) return esc(text)
    return text.split(new RegExp(`(${terms.join('|')})`, 'gi')).map((s, i) => (i % 2 ? `<mark>${esc(s)}</mark>` : esc(s))).join('')
  }
  /** 命中的就是标题时不再重复显示 */
  function snippet(h: Hit) {
    const s = h.snippet.replace(/^[\s#>*-]+/, '')
    return s === h.title ? esc(app.noteOf(h.path)?.excerpt ?? '') : light(s, query)
  }
  const place = (n: { root: string; rel: string }) => {
    const name = app.rootOf(n.root)?.name ?? ''
    return app.roots.length > 1 ? [name, parent(n.rel)].filter(Boolean).join(' › ') : parent(n.rel) || name
  }
  const items = $derived.by<Item[]>(() => {
    const q = query.trim().toLowerCase()
    const found = commands
      .filter(([t, w]) => q && (t.includes(q) || w.split(' ').some((x) => x.startsWith(q))))
      .map<Item>(([title, , aside, run]) => ({ key: title, title, aside, command: true, run }))
    if (!q) {
      const recent = app.recents.slice(0, 7).map<Item>((p) => {
        const n = app.known(p)
        return { key: p, title: n?.title ?? stem(p), sub: n?.root ? place(n) : p, run: (tab) => void app.openPath(p, { tab }) }
      })
      return [...recent, ...commands.slice(0, 5).map<Item>(([title, , aside, run]) => ({ key: title, title, aside, command: true, run }))]
    }
    const notes = hits.map<Item>((h) => ({
      key: h.path, title: h.title, html: snippet(h), sub: place(h),
      aside: h.count > 1 ? `${h.count} 处` : '', run: (tab) => void app.openPath(h.path, { tab, line: h.line > 1 ? h.line : undefined }),
    }))
    return [...notes, ...found]
  })

  $effect(() => {
    const q = query.trim()
    index = 0
    const mine = ++ticket
    if (!q) return void (hits = [])
    // 旧查询的结果晚到时直接丢弃
    const t = setTimeout(() => void call('search', { query: q }).then((r) => mine === ticket && (hits = r)), 60)
    return () => clearTimeout(t)
  })
  $effect(() => list?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: 'nearest' }))
  $effect(() => {
    const before = document.activeElement as HTMLElement | null
    input.focus()
    return () => before?.focus?.()
  })
  function run(i: Item | undefined, tab: boolean) {
    if (!i) return
    app.palette = false
    setTimeout(() => i.run(tab))
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing) return
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (d) index = (index + d + items.length) % Math.max(items.length, 1)
    else if (e.key === 'Enter') run(items[index], e.ctrlKey || e.metaKey)
    else if (e.key === 'Escape') app.palette = false
    else return
    e.preventDefault()
    e.stopPropagation()
  }
</script>

<div class="wrap" role="presentation" in:fade={{ duration: 110 }} onpointerdown={(e) => e.target === e.currentTarget && (app.palette = false)}>
  <div class="palette glass" role="dialog" aria-modal="true" aria-label="搜索">
    <label><Search size={20} /><input bind:this={input} bind:value={query} onkeydown={key} placeholder="搜索笔记、正文或命令" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="results" aria-activedescendant="r{index}" /></label>
    {#if items.length}
      <div class="results" id="results" role="listbox" bind:this={list}>
        {#each items as i, n (i.key)}
          {#if !query && n === items.findIndex((x) => !x.command)}<h4>最近</h4>{/if}
          {#if i.command && !items[n - 1]?.command}<h4>命令</h4>{/if}
          <button id="r{n}" data-i={n} role="option" aria-selected={n === index} tabindex="-1" class:on={n === index} onpointermove={() => (index = n)} onclick={(e) => run(i, e.ctrlKey)}>
            <span class="ico">{#if i.command}<Command size={16} />{:else}<FileText size={17} />{/if}</span>
            <span class="body"><b class="truncate">{i.title}</b>{#if i.html}<span class="snippet truncate">{@html i.html}</span>{/if}</span>
            <small class="truncate">{i.aside || i.sub || ''}</small>
          </button>
        {/each}
      </div>
    {:else}<p>没有找到「{query}」</p>{/if}
  </div>
</div>

<style>
  .wrap { position: fixed; inset: 0; z-index: 60; display: flex; justify-content: center; align-items: flex-start; padding: 13vh 16px 0; }
  .palette { width: 620px; max-width: 100%; border-radius: 22px; overflow: hidden; animation: drop 0.32s var(--spring); }
  @keyframes drop { from { transform: scale(0.96) translateY(-8px); opacity: 0; } }
  label { display: flex; align-items: center; gap: 12px; height: 58px; padding: 0 20px; color: var(--text-2); }
  input { flex: 1; border: 0; background: none; font-size: 19px; color: var(--text); letter-spacing: -0.01em; }
  input:focus-visible { outline: none; }
  input::placeholder { color: var(--text-3); }
  .results { max-height: min(430px, 56vh); padding: 0 8px 8px; overflow-y: auto; border-top: 0.5px solid var(--line); }
  h4 { margin: 0; padding: 11px 12px 5px; color: var(--text-3); font-size: 11.5px; font-weight: 600; }
  button { display: flex; align-items: center; gap: 11px; width: 100%; min-height: 40px; padding: 6px 12px; border-radius: 12px; text-align: left; }
  button.on { background: var(--accent); color: #fff; }
  .ico { display: grid; color: var(--accent-text); }
  .on .ico, .on small, .on .snippet { color: rgba(255, 255, 255, 0.86); }
  .body { display: grid; flex: 1; min-width: 0; }
  b { font-weight: 600; font-size: 13.5px; }
  .snippet { color: var(--text-2); font-size: 12px; }
  .snippet :global(mark) { background: none; color: var(--accent-text); font-weight: 700; }
  .on .snippet :global(mark) { color: #fff; }
  small { flex: none; max-width: 190px; color: var(--text-3); font-size: 11.5px; }
  @media (pointer: coarse) { .wrap { padding: calc(12px + env(safe-area-inset-top)) 12px 0; } button { min-height: 52px; } b { font-size: 16px; } .snippet { font-size: 13.5px; } }
  p { padding: 26px; border-top: 0.5px solid var(--line); color: var(--text-3); text-align: center; }
</style>
