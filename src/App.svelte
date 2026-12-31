<script lang="ts">
  import { onMount } from 'svelte'
  import { fade } from 'svelte/transition'
  import { frame } from './lib/api'
  import { app } from './lib/app.svelte'
  import AskDialog from './ui/AskDialog.svelte'
  import Banner from './ui/Banner.svelte'
  import Conflicts from './ui/Conflicts.svelte'
  import Editor from './ui/Editor.svelte'
  import Empty from './ui/Empty.svelte'
  import History from './ui/History.svelte'
  import MenuLayer from './ui/MenuLayer.svelte'
  import NoteList from './ui/NoteList.svelte'
  import Outline from './ui/Outline.svelte'
  import Palette from './ui/Palette.svelte'
  import Reader from './ui/Reader.svelte'
  import Settings from './ui/Settings.svelte'
  import Sidebar from './ui/Sidebar.svelte'
  import Status from './ui/Status.svelte'
  import Tabs from './ui/Tabs.svelte'
  import Toolbar from './ui/Toolbar.svelte'
  import Welcome from './ui/Welcome.svelte'
  import WindowControls from './ui/WindowControls.svelte'

  let width = $state(window.innerWidth)
  const narrow = $derived(width < 760)
  const tight = $derived(width < 1040)
  const root = document.documentElement

  onMount(() => {
    const query = matchMedia('(prefers-color-scheme: dark)')
    const system = () => (app.dark = app.settings.theme === 'auto' ? query.matches : app.settings.theme === 'dark')
    query.addEventListener('change', system)
    system()
    // 保存再慢也不让窗口关不掉
    frame.onClose(() => Promise.race([app.quit(), new Promise<void>((r) => setTimeout(r, 5000))]))
    void app
      .start()
      .catch((e) => {
        app.ready = true
        app.fail(e)
      })
      // 隐藏的窗口不会触发 requestAnimationFrame，这里不能等下一帧
      .finally(() => setTimeout(() => void frame.show()))
    return () => query.removeEventListener('change', system)
  })

  $effect(() => {
    const { theme, accent, font, size, leading, width } = app.settings
    app.dark = theme === 'auto' ? matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark'
    root.dataset.theme = app.dark ? 'dark' : 'light'
    root.dataset.accent = accent
    root.style.setProperty('--size', `${size}px`)
    root.style.setProperty('--leading', String(leading))
    root.style.setProperty('--width', `${width}px`)
    root.style.setProperty('--font-doc', `var(--font-${font === 'sans' ? 'ui' : font})`)
    void frame.theme(theme === 'auto' ? null : theme)
    if (app.ready) app.persist()
  })
  $effect(() => {
    void [app.mode, app.sidebar, app.list, app.outline, app.open.length, app.view]
    if (app.ready) app.persist()
  })

  function zen(on = !app.zen) {
    app.zen = on
    void frame.toggleFullscreen()
  }

  const keys: Record<string, () => unknown> = {
    'mod+n': () => app.create(),
    'mod+shift+n': () => app.library && app.newFolder(app.view.kind === 'folder' ? app.view.value : ''),
    'mod+o': () => app.openFiles(),
    'mod+s': () => app.save(),
    'mod+shift+s': () => app.saveAs(),
    'mod+w': () => app.close(),
    'mod+k': () => (app.palette = !app.palette),
    'mod+p': () => (app.palette = !app.palette),
    'mod+,': () => (app.sheet = app.sheet === 'settings' ? null : 'settings'),
    'mod+\\': () => (app.sidebar = app.list = !(app.sidebar || app.list)),
    'mod+shift+o': () => (app.outline = !app.outline),
    'mod+e': () => (app.mode = app.mode === 'read' ? 'edit' : 'read'),
    'mod+shift+e': () => (app.mode = app.mode === 'split' ? 'edit' : 'split'),
    'mod+/': () => (app.settings.live = !app.settings.live),
    'mod+tab': () => app.cycle(1),
    'mod+shift+tab': () => app.cycle(-1),
    'mod+=': () => (app.settings.size = Math.min(26, app.settings.size + 1)),
    'mod++': () => (app.settings.size = Math.min(26, app.settings.size + 1)),
    'mod+shift++': () => (app.settings.size = Math.min(26, app.settings.size + 1)),
    'mod+-': () => (app.settings.size = Math.max(12, app.settings.size - 1)),
    f11: () => zen(),
    // 屏蔽浏览器自带行为，避免误触刷新
    'mod+r': () => 0, f5: () => 0, 'mod+shift+r': () => 0, 'mod+g': () => 0, 'mod+j': () => 0, 'mod+u': () => 0,
  }
  function keydown(e: KeyboardEvent) {
    if (e.isComposing) return
    if (e.key === 'Escape' && app.zen && !app.menu && !app.palette && !app.sheet && !app.ask && !e.defaultPrevented) return zen(false)
    if (app.ask) return
    const mod = e.ctrlKey || e.metaKey
    const run = keys[`${mod ? 'mod+' : ''}${e.shiftKey ? 'shift+' : ''}${e.key.toLowerCase()}`]
    if (!run || (e.altKey && mod)) return
    e.preventDefault()
    e.stopPropagation()
    app.menu = null
    void run()
  }
</script>

<svelte:window
  bind:innerWidth={width}
  onkeydowncapture={keydown}
  onblur={() => void app.flush()}
  oncontextmenu={(e) => {
    if (!(e.target as HTMLElement).closest('input, textarea, .cm-content, .reader')) e.preventDefault()
  }}
/>

{#if app.ready}
  {#if !app.library && !app.docs.length}
    <Welcome />
  {:else}
    <div class="shell" class:narrow class:zen={app.zen} class:floating={narrow && (app.sidebar || app.list)}>
      {#if !app.zen && app.sidebar && !(narrow && !app.list)}<Sidebar {tight} />{/if}
      {#if !app.zen && app.list && app.library}<NoteList {narrow} />{/if}
      <main class="main">
        <Toolbar {narrow} />
        {#if app.docs.length > 1 && !app.zen}<Tabs />{/if}
        <Banner />
        <div class="stage" class:split={app.mode === 'split' && !narrow} class:read={app.mode === 'read'}>
          <Editor />
          {#if app.active && app.mode !== 'edit' && !(narrow && app.mode === 'split')}<Reader />{/if}
          {#if !app.active}<Empty />{/if}
          {#if app.outline && app.active && !tight && app.mode !== 'split' && !app.zen}<Outline />{/if}
        </div>
        {#if !app.zen}<Status />{/if}
      </main>
    </div>
  {/if}
  <WindowControls />
{/if}

{#if app.palette}<Palette />{/if}
{#if app.sheet === 'settings'}<Settings />{/if}
{#if app.sheet === 'history' && app.active}<History doc={app.active} />{/if}
{#if app.sheet === 'conflicts'}<Conflicts />{/if}
{#if app.menu}<MenuLayer />{/if}
{#if app.ask}<AskDialog ask={app.ask} />{/if}
{#if app.toast}
  <div class="toast glass no-print" class:bad={app.toast.bad} role="status" transition:fade={{ duration: 160 }}>
    <span>{app.toast.text}</span>
    {#if app.toast.action}
      <button class="btn plain" onclick={() => { app.toast?.run?.(); app.toast = null }}>{app.toast.action}</button>
    {/if}
  </div>
{/if}

<style>
  .shell { display: flex; height: 100%; }
  .main { position: relative; display: flex; flex-direction: column; flex: 1; min-width: 0; background: var(--bg); }
  .stage { position: relative; display: flex; flex: 1; min-height: 0; --pad-top: 22px; }
  .zen .stage { --pad-top: 9vh; }
  .stage :global(> .editor) { flex: 1; min-width: 0; }
  .stage.split :global(> .editor), .stage.split :global(> .reader) { flex: 1 1 50%; width: 50%; }
  .stage.split :global(> .reader) { border-left: 1px solid var(--line-2); }
  .stage.read :global(> .editor) { display: none; }
  .narrow.floating .main { display: none; }
  .toast {
    position: fixed; left: 50%; bottom: 44px; z-index: 90; display: flex; align-items: center; gap: 6px; max-width: min(560px, 90vw);
    min-height: 40px; padding: 6px 18px; border-radius: 20px; font-weight: 500; transform: translateX(-50%); animation: rise 0.38s var(--spring);
  }
  .toast.bad { color: var(--red); }
  @keyframes rise { from { transform: translate(-50%, 16px) scale(0.96); } }
  @media print { .shell, .main, .stage { display: block; height: auto; } }
</style>
