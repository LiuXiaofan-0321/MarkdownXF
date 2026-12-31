<script lang="ts">
  import { EditorView } from '@codemirror/view'
  import { onMount, untrack } from 'svelte'
  import { app, type Doc } from '../lib/app.svelte'

  let host: HTMLElement
  let view: EditorView | undefined
  let shown: Doc | null = null

  onMount(() => {
    view = new EditorView({ parent: host })
    app.editor = view
    show(app.active)
    return () => {
      if (shown && view) shown.scroll = view.scrollDOM.scrollTop
      view?.destroy()
      app.editor = null
    }
  })

  function show(doc: Doc | null) {
    if (!view || doc === shown) return
    if (shown) shown.scroll = view.scrollDOM.scrollTop
    shown = doc
    if (!doc) return
    view.setState(doc.state)
    view.dispatch({ effects: app.setup.slot.reconfigure(app.setup.options(app.options)) })
    const top = doc.scroll
    requestAnimationFrame(() => view && shown === doc && (view.scrollDOM.scrollTop = top))
  }

  $effect(() => {
    const doc = app.active
    untrack(() => show(doc))
  })
  $effect(() => {
    const options = app.options
    void app.settings.remoteImages
    view?.dispatch({ effects: app.setup.slot.reconfigure(app.setup.options(options)) })
  })
  // 字号、字体、深浅色变化后重新测量
  $effect(() => {
    void [app.settings.size, app.settings.leading, app.settings.width, app.settings.font, app.mode, app.outline]
    view?.requestMeasure()
  })
</script>

<div class="editor no-print" class:hidden={!app.active} bind:this={host}></div>

<style>
  .editor { height: 100%; min-height: 0; overflow: hidden; }
  .hidden { display: none; }
</style>
