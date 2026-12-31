<script lang="ts">
  import Cloud from '@lucide/svelte/icons/cloud'
  import Info from '@lucide/svelte/icons/info'
  import Keyboard from '@lucide/svelte/icons/keyboard'
  import FolderClosed from '@lucide/svelte/icons/folder'
  import Palette from '@lucide/svelte/icons/palette'
  import PenLine from '@lucide/svelte/icons/pen-line'
  import { call, reason } from '../lib/api'
  import { app } from '../lib/app.svelte'
  import { ago } from '../lib/util'
  import Logo from './Logo.svelte'
  import Sheet from './Sheet.svelte'
  import Switch from './Switch.svelte'

  const s = app.settings
  const tabs = [
    { id: 'look', label: '外观', icon: Palette, color: '#0a84ff' },
    { id: 'edit', label: '编辑', icon: PenLine, color: '#ff9500' },
    { id: 'library', label: '文件夹', icon: FolderClosed, color: '#ffb800' },
    { id: 'sync', label: '同步', icon: Cloud, color: '#32ade6' },
    { id: 'keys', label: '快捷键', icon: Keyboard, color: '#8e8e93' },
    { id: 'about', label: '关于', icon: Info, color: '#5856d6' },
  ]
  const themes = [['auto', '自动'], ['light', '浅色'], ['dark', '深色']] as const
  const accents = [['blue', '蓝色', '#007aff'], ['purple', '紫色', '#a550c8'], ['pink', '粉色', '#f0407f'], ['red', '红色', '#f0453d'], ['orange', '橙色', '#f07d0a'], ['green', '绿色', '#34a853'], ['graphite', '石墨', '#7a7a80']]
  const fonts = [['sans', '系统', '--font-ui'], ['serif', '衬线', '--font-serif'], ['mono', '等宽', '--font-mono']] as const
  const keys = [
    ['搜索笔记与命令', 'Ctrl K'], ['新建笔记', 'Ctrl N'], ['打开文件', 'Ctrl O'], ['打开文件夹', 'Ctrl Shift K'], ['导出 PDF', 'Ctrl P'], ['保存', 'Ctrl S'], ['关闭文稿', 'Ctrl W'], ['切换标签', 'Ctrl Tab'],
    ['编辑与阅读', 'Ctrl E'], ['分栏', 'Ctrl Shift E'], ['显示源码', 'Ctrl /'], ['隐藏或显示侧栏', 'Ctrl \\'], ['大纲', 'Ctrl Shift O'], ['进入或退出专注', 'F11、Esc'],
    ['文内查找', 'Ctrl F'], ['粗体、斜体', 'Ctrl B、Ctrl I'], ['链接', 'Ctrl L'], ['标题 1 到 6', 'Ctrl 1…6'], ['恢复正文', 'Ctrl 0'], ['任务清单', 'Ctrl Shift 9'], ['调整字号', 'Ctrl + / −'], ['插入菜单', '行首输入 /'],
  ]

  let repo = $state(app.sync?.repo ?? '')
  let branch = $state(app.sync?.branch ?? '')
  let token = $state('')
  let busy = $state(false)
  let error = $state('')
  async function bind() {
    busy = true
    error = ''
    try {
      app.sync = await call('sync_bind', { repo, branch, token })
      token = ''
      if (!app.sync.private) {
        const go = await app.confirm({
          title: '这是公开仓库', body: '同步后，任何人都能看到这个笔记库里的内容。建议改用私有仓库。', ok: '仍然使用', danger: true,
        })
        if (!go) {
          await call('sync_unbind')
          app.sync = null
          return
        }
      }
      void app.syncNow()
    } catch (e) {
      error = reason(e)
    } finally {
      busy = false
    }
  }
  async function unbind() {
    if (!(await app.confirm({ title: '断开同步？', body: '本机和 GitHub 上的笔记都会保留，只清除这台电脑上的令牌。', ok: '断开' }))) return
    await app.try(async () => {
      await call('sync_unbind')
      app.sync = null
      app.syncError = null
    })
  }
</script>

{#snippet range(label: string, key: 'size' | 'leading' | 'width', min: number, max: number, step: number, unit = '')}
  <label class="line"><span class="grow">{label}</span><input type="range" {min} {max} {step} bind:value={s[key]} style:--p="{((s[key] - min) / (max - min)) * 100}%" aria-label={label} /><output>{key === 'leading' ? s[key].toFixed(2) : s[key]}{unit}</output></label>
{/snippet}
{#snippet toggle(label: string, hint: string, key: 'live' | 'typewriter' | 'dim' | 'spell' | 'blink' | 'autosave' | 'remoteImages' | 'syncAuto')}
  <div class="line"><span class="grow">{label}{#if hint}<small>{hint}</small>{/if}</span><Switch bind:checked={s[key]} {label} /></div>
{/snippet}

<Sheet title="设置" close={() => (app.sheet = null)}>
  <nav>
    {#each tabs as t (t.id)}
      <button class:on={app.settingsTab === t.id} onclick={() => (app.settingsTab = t.id)}><i style:background={t.color}><t.icon size={14} color="#fff" strokeWidth={2} /></i>{t.label}</button>
    {/each}
  </nav>
  <section>
    <h2>{tabs.find((t) => t.id === app.settingsTab)?.label}</h2>
    {#if app.settingsTab === 'look'}
      <div class="group themes">
        {#each themes as [id, label] (id)}
          <button class:on={s.theme === id} aria-pressed={s.theme === id} onclick={() => (s.theme = id)}>
            <span class="preview {id}"><i></i><b></b><em></em><em></em><em></em></span>{label}
          </button>
        {/each}
      </div>
      <div class="group">
        <div class="line"><span class="grow">强调色</span><div class="accents">{#each accents as [id, label, color] (id)}<button class:on={s.accent === id} title={label} aria-label={label} aria-pressed={s.accent === id} style:--c={color} onclick={() => (s.accent = id!)}></button>{/each}</div></div>
      </div>
      <div class="group">
        <div class="line"><span class="grow">正文字体</span><div class="choice">{#each fonts as [id, label, f] (id)}<button class:on={s.font === id} aria-pressed={s.font === id} style:font-family="var({f})" onclick={() => (s.font = id)}>{label}</button>{/each}</div></div>
        {@render range('字号', 'size', 12, 26, 1, ' px')}
        {@render range('行距', 'leading', 1.4, 2.2, 0.05)}
        {@render range('版心宽度', 'width', 560, 1100, 20, ' px')}
      </div>
    {:else if app.settingsTab === 'edit'}
      <div class="group">
        {@render toggle('边写边排版', '标记只在光标靠近时显示。关闭后始终显示 Markdown 源码。', 'live')}
        {@render toggle('打字机模式', '正在写的那一行保持在窗口中部。', 'typewriter')}
        {@render toggle('突出当前段落', '其余段落变淡。', 'dim')}
        {@render toggle('光标闪烁', '关闭时光标常亮。打开后以柔和的明暗变化闪烁。', 'blink')}
        {@render toggle('拼写检查', '', 'spell')}
      </div>
      <div class="group">
        {@render toggle('自动保存单独打开的文件', '侧栏文件夹里的笔记始终自动保存。关闭时按 Ctrl+S 保存，未保存的内容会留作草稿。', 'autosave')}
        {@render toggle('自动加载网络图片', '关闭时点按图片再加载，对方网站不会知道你打开了文稿。', 'remoteImages')}
      </div>
    {:else if app.settingsTab === 'library'}
      <h5>默认笔记库</h5>
      <div class="group">
        <div class="line"><span class="grow">{app.library?.name ?? '尚未选择'}<small class="path">{app.library?.root ?? app.missing ?? '新建的笔记会先放在这里，也只有它会参与 GitHub 同步。'}</small></span><button class="btn" onclick={() => void app.chooseLibrary()}>{app.library ? '更换' : '选择'}…</button></div>
        {#if app.library}<div class="line"><span class="grow">内容</span><span class="dim">{app.library.notes.length} 篇，{app.library.folders.length} 个文件夹</span></div>{/if}
      </div>
      <h5>打开的文件夹</h5>
      <div class="group">
        {#each app.roots.filter((r) => !r.main) as r (r.root)}
          <div class="line"><span class="grow">{r.name}<small class="path">{r.missing ?? r.root}</small></span><span class="dim">{r.missing || r.loading ? '' : `${r.notes.length} 篇`}</span><button class="btn" onclick={() => void app.closeFolder(r.root)}>移除</button></div>
        {/each}
        <div class="line"><span class="grow dim">可以同时打开多个项目文件夹，里面的 Markdown 会列在侧栏。</span><button class="btn" onclick={() => void app.openFolder()}>打开文件夹…</button></div>
      </div>
      <p class="note">笔记就是文件夹里的普通 .md 文件，可以随时用其他软件打开。这里不会往文件夹里添加索引或配置，移除也不会删除文件。</p>
    {:else if app.settingsTab === 'sync'}
      {#if !app.library}
        <p class="note">先选择默认笔记库，再设置同步。</p><button class="btn" onclick={() => (app.settingsTab = 'library')}>前往文件夹设置</button>
      {:else if app.sync}
        <div class="group">
          <div class="line"><span class="grow">{app.sync.repo}<small>{app.sync.branch} 分支 · {app.sync.private ? '私有' : '公开'}仓库</small></span><button class="btn" disabled={app.syncing} onclick={() => void app.syncNow()}>{app.syncing ? '正在同步…' : '立即同步'}</button></div>
          <div class="line"><span class="grow">上次同步</span><span class="dim">{app.sync.lastSync ? ago(app.sync.lastSync) : '还没有'}{app.sync.pending ? ` · ${app.sync.pending} 项待上传` : ''}</span></div>
          {#if app.sync.conflicts.length}<div class="line"><span class="grow">{app.sync.conflicts.length} 篇笔记需要你决定</span><button class="btn primary" onclick={() => (app.sheet = 'conflicts')}>查看</button></div>{/if}
          {@render toggle('自动同步', '停笔半分钟后同步，另外每五分钟检查一次。', 'syncAuto')}
        </div>
        {#if app.syncError}<p class="note bad">{app.syncError.message}</p>{/if}
        <button class="btn text-danger" onclick={unbind}>断开同步</button>
      {:else}
        <p class="note">默认笔记库会同步到你自己的 GitHub 仓库，建议用一个专门的私有仓库。令牌保存在系统凭据库，不会写进任何文件。</p>
        <form class="group" onsubmit={(e) => { e.preventDefault(); void bind() }}>
          <label class="line"><span>仓库</span><input class="field" bind:value={repo} placeholder="用户名/仓库名" spellcheck="false" autocomplete="off" /></label>
          <label class="line"><span>分支</span><input class="field" bind:value={branch} placeholder="默认分支" spellcheck="false" autocomplete="off" /></label>
          <label class="line"><span>令牌</span><input class="field" type="password" bind:value={token} placeholder="github_pat_…" autocomplete="off" /></label>
          <div class="line end">{#if error}<span class="bad grow">{error}</span>{/if}<button class="btn primary" disabled={busy || !repo.trim() || !token.trim()}>{busy ? '正在连接…' : '连接并同步'}</button></div>
        </form>
        <button class="btn plain" onclick={() => void app.openLink('https://github.com/settings/personal-access-tokens/new')}>在 GitHub 创建令牌</button>
        <p class="note">选「Only select repositories」并只勾这个仓库，权限给 Contents: Read and write 就够了。</p>
      {/if}
    {:else if app.settingsTab === 'keys'}
      <div class="group">{#each keys as [label, k] (label)}<div class="line slim"><span class="grow">{label}</span><kbd>{k}</kbd></div>{/each}</div>
    {:else}
      <div class="about"><Logo size={84} /><h3>MarkdownXF</h3><p>版本 {app.version}</p><p>轻快的本地 Markdown 编辑器</p><button class="btn plain" onclick={() => void app.openLink('https://github.com/LiuXiaofan-0321/MarkdownXF')}>项目主页</button></div>
    {/if}
  </section>
</Sheet>

<style>
  nav { flex: none; width: 176px; padding: 16px 10px; background: var(--side); }
  nav button { display: flex; align-items: center; gap: 9px; width: 100%; height: 34px; padding: 0 9px; margin-bottom: 1px; border-radius: 10px; }
  nav button:hover { background: var(--fill); }
  nav button.on { background: var(--fill-2); font-weight: 600; }
  nav i { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 6.5px; }
  section { flex: 1; min-width: 0; padding: 18px 24px 28px; overflow-y: auto; }
  h2 { margin-bottom: 14px; font-size: 17px; font-weight: 700; }
  h5 { margin: 0 0 7px 4px; color: var(--text-2); font-size: 12px; font-weight: 600; }
  .group { margin-bottom: 16px; border-radius: 14px; background: var(--fill); }
  .line { display: flex; align-items: center; gap: 14px; min-height: 46px; padding: 8px 14px; }
  .line.slim { min-height: 36px; padding: 6px 14px; }
  .line + .line { border-top: 0.5px solid var(--line); }
  .line > span:first-child:not(.grow) { width: 44px; }
  .line.end { justify-content: flex-end; }
  small { display: block; margin-top: 1px; color: var(--text-2); font-size: 12px; line-height: 1.5; }
  .path { user-select: text; word-break: break-all; }
  .dim { color: var(--text-2); }
  .note { margin: 0 4px 14px; color: var(--text-2); font-size: 12.5px; line-height: 1.65; }
  .bad { color: var(--red); }
  kbd { padding: 4px 8px; border-radius: 7px; background: var(--fill); color: var(--text-2); }
  .themes { display: flex; gap: 12px; padding: 14px; }
  .themes button { display: grid; flex: 1; gap: 7px; justify-items: center; color: var(--text-2); font-size: 12px; }
  .themes button.on { color: var(--text); font-weight: 600; }
  .preview { position: relative; display: block; width: 100%; height: 72px; border-radius: 11px; overflow: hidden; background: #fff; box-shadow: 0 0 0 1px var(--line); transition: box-shadow 0.2s; }
  .on .preview { box-shadow: 0 0 0 3px var(--accent); }
  .preview.dark { background: #1c1c1e; }
  .preview.auto { background: linear-gradient(105deg, #fff 50%, #1c1c1e 50.3%); }
  .preview i { position: absolute; inset: 6px auto 6px 6px; width: 24%; border-radius: 6px; background: rgba(140, 140, 150, 0.22); }
  .preview b, .preview em { position: absolute; left: 38%; height: 4px; border-radius: 2px; background: rgba(140, 140, 150, 0.5); }
  .preview b { top: 16px; width: 26%; height: 6px; background: var(--accent); }
  .preview em:nth-of-type(1) { top: 31px; width: 50%; } .preview em:nth-of-type(2) { top: 41px; width: 44%; } .preview em:nth-of-type(3) { top: 51px; width: 32%; }
  .accents { display: flex; gap: 9px; }
  .accents button { width: 20px; height: 20px; border-radius: 50%; background: var(--c); transition: transform 0.25s var(--spring); }
  .accents button:hover { transform: scale(1.12); }
  .accents .on { box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--c); }
  .choice { display: flex; padding: 2px; border-radius: 10px; background: var(--fill-2); }
  .choice button { padding: 4px 16px; border-radius: 8px; }
  .choice .on { background: var(--card); box-shadow: var(--shadow-1); font-weight: 600; }
  output { width: 52px; color: var(--text-2); text-align: right; font-variant-numeric: tabular-nums; }
  input[type='range'] { appearance: none; width: 190px; height: 20px; background: none; }
  input[type='range']::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--accent) var(--p), var(--fill-2) var(--p)); }
  input[type='range']::-webkit-slider-thumb { appearance: none; width: 20px; height: 20px; margin-top: -8px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.2); }
  .about { display: grid; justify-items: center; gap: 5px; padding: 36px 0; color: var(--text-2); }
  .about h3 { margin-top: 12px; color: var(--text); font-size: 20px; }
  @media (max-width: 620px) { nav { width: 54px; padding: 16px 8px; } nav button { font-size: 0; } section { padding: 18px 16px 28px; } .line { flex-wrap: wrap; } input[type='range'] { width: 130px; } }
</style>
