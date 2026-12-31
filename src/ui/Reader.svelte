<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { toggleTask } from '../editor/live'
  import { app, type Doc } from '../lib/app.svelte'
  import { frontMatter, render } from '../lib/markdown'
  import { diagram, highlight, loadImage, math } from '../lib/rich'

  let box: HTMLElement
  let article: HTMLElement
  let shown: Doc | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const keyOf = new WeakMap<Node, string>()
  const strip = (html: string) => html.replace(/ data-line="\d+"/g, '')

  /** 只替换变化的块，图片、公式和图表不会闪烁 */
  function patch(next: DocumentFragment, fresh: boolean) {
    const a = fresh ? [] : [...article.children]
    const b = [...next.children]
    b.forEach((n) => keyOf.set(n, strip(n.outerHTML)))
    const same = (x: Element, y: Element) => keyOf.get(x) === keyOf.get(y)
    const lines = (old: Element, now: Element) => {
      if (now.hasAttribute('data-line')) old.setAttribute('data-line', now.getAttribute('data-line')!)
      const from = old.querySelectorAll('[data-line]')
      now.querySelectorAll('[data-line]').forEach((n, i) => from[i]?.setAttribute('data-line', n.getAttribute('data-line')!))
    }
    let i = 0
    while (i < a.length && i < b.length && same(a[i]!, b[i]!)) lines(a[i]!, b[i++]!)
    let j = 0
    while (j < a.length - i && j < b.length - i && same(a[a.length - 1 - j]!, b[b.length - 1 - j]!)) {
      lines(a[a.length - 1 - j]!, b[b.length - 1 - j]!)
      j++
    }
    const fresh_ = b.slice(i, b.length - j)
    if (fresh) article.replaceChildren(...fresh_)
    else {
      const anchor = a[a.length - j] ?? null
      a.slice(i, a.length - j).forEach((n) => n.remove())
      fresh_.forEach((n) => article.insertBefore(n, anchor))
    }
    fresh_.forEach(enrich)
  }

  function enrich(el: Element) {
    const all = <T extends Element>(s: string) => [...(el.matches(s) ? [el as T] : []), ...el.querySelectorAll<T>(s)]
    const doc = shown
    all<HTMLImageElement>('img').forEach((img) => loadImage(img, doc?.path ?? null, img.dataset.src ?? '', app.settings.remoteImages))
    all<HTMLElement>('.math').forEach((m) => void math(m, m.textContent ?? '', !!m.dataset.display))
    all<HTMLElement>('.diagram').forEach((d) => {
      d.dataset.source = d.textContent ?? ''
      void diagram(d, d.dataset.source)
    })
    all<HTMLElement>('pre').forEach((pre) => {
      const code = pre.querySelector('code')
      if (!code) return
      const text = code.textContent ?? ''
      void highlight(text, pre.dataset.lang ?? '').then((f) => f && code.replaceChildren(f))
      const b = document.createElement('button')
      b.className = 'copy'
      b.textContent = '拷贝'
      b.onclick = () => void navigator.clipboard.writeText(text).then(() => {
        b.textContent = '已拷贝'
        setTimeout(() => (b.textContent = '拷贝'), 1400)
      })
      pre.append(b)
    })
  }

  function update(fresh: boolean) {
    clearTimeout(timer)
    timer = undefined
    if (!app.active) return
    shown = app.active
    patch(render(shown.text), fresh)
    if (fresh) box.scrollTop = shown.readScroll
  }
  $effect(() => {
    const doc = app.active
    void [doc?.rev, app.dark, app.settings.remoteImages]
    if (!doc) return
    const fresh = doc !== shown || look !== `${app.dark}${app.settings.remoteImages}`
    look = `${app.dark}${app.settings.remoteImages}`
    if (fresh) {
      if (shown && shown !== doc) shown.readScroll = box.scrollTop
      update(true)
    } else timer ??= setTimeout(() => update(false), Math.min(400, 60 + doc.state.doc.length / 2000))
  })
  let look = ''

  // 分栏时两侧按源文行号对齐滚动
  let lead: 'edit' | 'read' = 'edit'
  function marks() {
    const top = box.getBoundingClientRect().top - box.scrollTop
    return [...article.querySelectorAll<HTMLElement>('[data-line]')].map((e) => ({ line: Number(e.dataset.line), y: e.getBoundingClientRect().top - top }))
  }
  function follow() {
    const v = app.editor
    if (!v || lead !== 'edit' || app.mode !== 'split') return
    const y = v.scrollDOM.scrollTop
    const block = v.lineBlockAtHeight(y)
    const line = v.state.doc.lineAt(block.from).number + (y - block.top) / Math.max(block.height, 1)
    const m = marks()
    const i = m.findLastIndex((x) => x.line <= line)
    if (i < 0) return void (box.scrollTop = 0)
    const a = m[i]!
    const b = m[i + 1]
    box.scrollTop = a.y - 20 + (b && b.line > a.line ? ((line - a.line) / (b.line - a.line)) * (b.y - a.y) : 0)
  }
  function scrolled() {
    const v = app.editor
    if (!v || lead !== 'read' || app.mode !== 'split') return
    const m = marks()
    const i = m.findLastIndex((x) => x.y <= box.scrollTop + 20)
    if (i < 0) return void (v.scrollDOM.scrollTop = 0)
    const a = m[i]!
    const b = m[i + 1]
    const line = a.line + (b ? ((box.scrollTop + 20 - a.y) / Math.max(1, b.y - a.y)) * (b.line - a.line) : 0)
    const l = v.state.doc.line(Math.min(Math.floor(line) || 1, v.state.doc.lines))
    v.scrollDOM.scrollTop = v.lineBlockAt(l.from).top
  }

  onMount(() => {
    const v = app.editor
    const enter = () => (lead = 'edit')
    v?.scrollDOM.addEventListener('scroll', follow, { passive: true })
    v?.dom.addEventListener('pointerenter', enter)
    v?.dom.addEventListener('focusin', enter)
    app.readerJump = (line) => {
      void tick().then(() => {
        const el = [...article.querySelectorAll<HTMLElement>('[data-line]')].findLast((e) => Number(e.dataset.line) <= line)
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
    return () => {
      if (shown) shown.readScroll = box.scrollTop
      clearTimeout(timer)
      v?.scrollDOM.removeEventListener('scroll', follow)
      v?.dom.removeEventListener('pointerenter', enter)
      v?.dom.removeEventListener('focusin', enter)
      app.readerJump = null
    }
  })

  function click(e: MouseEvent) {
    const el = e.target as HTMLElement
    const a = el.closest('a')
    if (a) {
      e.preventDefault()
      const href = a.getAttribute('href') ?? ''
      if (href.startsWith('#')) {
        const id = decodeURIComponent(href.slice(1))
        const slug = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
        const target = document.getElementById(id) ?? [...article.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((h) => slug(h.textContent ?? '') === id.toLowerCase())
        target?.scrollIntoView({ behavior: 'smooth' })
      } else void app.openLink(href)
    } else if (el instanceof HTMLInputElement && el.classList.contains('check')) {
      e.preventDefault()
      const line = Number(el.closest<HTMLElement>('li')?.dataset.line)
      if (line && app.editor && !app.active?.readonly) toggleTask(app.editor, line)
    }
  }
  const tags = $derived.by(() => {
    void app.active?.rev
    return app.active && frontMatter(app.active.text) ? (app.activeNote?.tags ?? []) : []
  })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="reader" bind:this={box} onscroll={scrolled} onpointerenter={() => (lead = 'read')} onclick={click}>
  {#if tags.length}<div class="meta">{#each tags as t (t)}<span>#{t}</span>{/each}</div>{/if}
  <article class="prose" bind:this={article}></article>
</div>

<style>
  .reader { flex: 1; min-width: 0; height: 100%; overflow-y: auto; padding: calc(var(--pad-top) + 4px) 48px 30vh; font-family: var(--font-doc); user-select: text; cursor: auto; }
  .prose { max-width: var(--width); margin: 0 auto; --size: inherit; font-size: var(--doc-size); --doc-size: 1em; }
  .reader { font-size: var(--size); }
  .meta { display: flex; flex-wrap: wrap; gap: 6px; max-width: var(--width); margin: 0 auto 14px; font: 12px var(--font-ui); }
  .meta span { padding: 3px 10px; border-radius: 12px; background: var(--fill); color: var(--text-2); }
  .reader :global(.copy) {
    position: absolute; top: 8px; right: 8px; padding: 4px 11px; border-radius: 9px; background: var(--card); box-shadow: var(--shadow-1);
    color: var(--text-2); font: 12px var(--font-ui); opacity: 0; transition: opacity 0.15s;
  }
  .reader :global(pre:hover .copy), .reader :global(.copy:focus-visible) { opacity: 1; }
  @media print { .reader { height: auto; overflow: visible; padding: 0; } .reader :global(.copy) { display: none; } }
</style>
