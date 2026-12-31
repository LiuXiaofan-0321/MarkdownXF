<script lang="ts">
  import Cloud from '@lucide/svelte/icons/cloud'
  import FileText from '@lucide/svelte/icons/file-text'
  import Sparkles from '@lucide/svelte/icons/wand-sparkles'
  import { mobile } from '../lib/api'
  import { app } from '../lib/app.svelte'
  import Logo from './Logo.svelte'
  const points = [
    { icon: Sparkles, title: '边写边排版', text: '标题、清单、表格和公式直接呈现成品，标记只在需要时出现。' },
    { icon: FileText, title: '就是普通文件', text: '每篇笔记都是普通的 .md 文件。打开任意文件夹，里面的 Markdown 都会列出来。' },
    { icon: Cloud, title: '在自己的仓库里同步', text: '可选连接 GitHub 私有仓库。两端改到同一处，两份都留。' },
  ]
</script>

<div class="welcome" data-tauri-drag-region>
  <div class="card">
    <Logo size={88} />
    <h1>欢迎使用 MarkdownXF</h1>
    {#if app.missing}<p class="missing">{app.missing}</p>{/if}
    <ul>
      {#each points as p, i (p.title)}
        <li style:animation-delay="{120 + i * 70}ms"><p.icon size={26} strokeWidth={1.6} /><div><b>{p.title}</b><p>{p.text}</p></div></li>
      {/each}
    </ul>
    <button class="btn primary big" onclick={() => void app.defaultLibrary()}>开始使用</button>
    <small>{mobile ? '笔记会存到「文件」App 里的 MarkdownXF' : '笔记会存到「文档」里的 MarkdownXF 文件夹'}</small>
    <div class="other"><button class="btn plain" onclick={() => void app.openFolder()}>打开文件夹</button><button class="btn plain" onclick={() => void app.openFiles()}>只打开一个文件</button></div>
  </div>
</div>

<style>
  .welcome { display: grid; place-items: center; height: 100%; overflow-y: auto; }
  .card { display: grid; justify-items: center; width: 430px; max-width: calc(100vw - 40px); padding: 32px 0; animation: up 0.6s var(--spring); }
  @keyframes up { from { opacity: 0; transform: translateY(18px); } }
  h1 { margin-top: 18px; font-size: 29px; font-weight: 700; letter-spacing: -0.025em; }
  ul { display: grid; gap: 20px; margin: 32px 0 34px; padding: 0; list-style: none; }
  li { display: flex; gap: 18px; align-items: flex-start; animation: up 0.6s var(--spring) backwards; }
  li :global(svg) { margin-top: 3px; color: var(--accent-text); }
  li b { font-size: 14px; font-weight: 600; }
  li p { margin-top: 2px; color: var(--text-2); font-size: 13.5px; line-height: 1.6; }
  .big { width: 260px; }
  small { margin-top: 10px; color: var(--text-3); font-size: 12px; }
  .missing { margin-top: 8px; color: var(--orange); }
  .other { display: flex; gap: 8px; margin-top: 14px; }
</style>
