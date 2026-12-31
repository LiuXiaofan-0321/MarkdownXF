// 在真实 Windows 上操作安装好的正式版：打开文件夹、收起侧栏、专注、关闭、最近打开、导出 PDF。
// 先运行 tests/smoke.ps1，它会安装程序并单独打开过一篇文稿。
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const EXE = path.join(process.env.LOCALAPPDATA, 'MarkdownXF', 'markdownxf.exe')
const OUT = path.resolve('smoke')
const PROJECT = path.join(os.tmpdir(), '项目', '极光天气')
const wait = (t) => new Promise((r) => setTimeout(r, t))
const until = async (run, what, tries = 100) => {
  for (let i = 0; i < tries; i++) {
    if (await Promise.resolve().then(run).catch(() => false)) return
    await wait(100)
  }
  assert.fail(`等不到：${what}`)
}
const ps = (script, env = {}) => {
  const r = spawnSync('pwsh', ['-NoProfile', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n$ErrorActionPreference = 'Stop'\n${script}`], { env: { ...process.env, ...env }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  return r.stdout.trim()
}
const desktop = (name) => ps(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
[Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $bmp.Save($env:TO)`, { TO: path.join(OUT, `${name}.png`) })
/** 在系统的保存对话框里填好路径并确认。模拟按键偶尔会丢掉 Ctrl，所以走无障碍接口 */
const saveTo = (file) => ps(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Native -Name Win -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);'
$h = [IntPtr]::Zero
foreach ($i in 1..100) { foreach ($t in 'Save As', '另存为') { $h = [Native.Win]::FindWindow('#32770', $t); if ($h -ne [IntPtr]::Zero) { break } }; if ($h -ne [IntPtr]::Zero) { break }; Start-Sleep -Milliseconds 100 }
if ($h -eq [IntPtr]::Zero) { throw '没有出现保存对话框' }
$dialog = [Windows.Automation.AutomationElement]::FromHandle($h)
function find($id, $type) {
  $byId = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty, $id)
  $byType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
  $c = [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@($byId, $byType))
  foreach ($i in 1..50) { $e = $dialog.FindFirst([Windows.Automation.TreeScope]::Descendants, $c); if ($e) { return $e }; Start-Sleep -Milliseconds 100 }
  throw "对话框里没有 $id"
}
$name = (find '1001' ([Windows.Automation.ControlType]::Edit)).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
$suggested = $name.Current.Value
$name.SetValue($env:TO)
(find '1' ([Windows.Automation.ControlType]::Button)).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
$suggested`, { TO: file })

fs.mkdirSync(OUT, { recursive: true })
for (const d of ['docs/接口', 'node_modules/x', 'src']) fs.mkdirSync(path.join(PROJECT, d), { recursive: true })
// Node 22 的 cpSync 在 Windows 上处理不好中文路径，逐个复制
for (const f of fs.readdirSync('tests/fixtures', { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue
  const from = path.join(f.parentPath, f.name)
  const to = path.join(PROJECT, path.relative('tests/fixtures', from))
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}
fs.writeFileSync(path.join(PROJECT, 'README.md'), '# 极光天气\r\n\r\n先读[架构](docs/架构.md)。\r\n')
fs.writeFileSync(path.join(PROJECT, 'docs/架构.md'), '# 架构\r\n\r\n每十分钟取一次数据。\r\n')
fs.writeFileSync(path.join(PROJECT, 'docs/接口/预报.markdown'), '# 预报\r\n')
fs.writeFileSync(path.join(PROJECT, 'node_modules/x/README.md'), '# 依赖\r\n')
fs.writeFileSync(path.join(PROJECT, 'src/a.ts'), '1')

const DEBUG = '--remote-debugging-port=9333'
// 以管理员身份运行时 WebView2 不理会环境变量，只认系统策略。只在一次性的 CI 机器上写注册表
if (process.env.CI) {
  const r = spawnSync('reg', ['add', 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'markdownxf.exe', '/d', DEBUG, '/f'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
}

async function start(...args) {
  const from = Date.now()
  const app = spawn(EXE, args, { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: DEBUG } })
  let browser, why
  for (let i = 0; i < 80 && !browser; i++) {
    browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch((e) => { why = e; return wait(250) })
  }
  if (!browser) {
    console.log(ps(`Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object CommandLine -notlike '*--type=*' | ForEach-Object CommandLine`))
    throw why
  }
  let page
  await until(() => (page = browser.contexts()[0].pages().find((p) => p.url().includes('tauri.localhost'))), '主窗口')
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.shell, .welcome').first().waitFor()
  console.log(`启动 ${Date.now() - from} ms`)
  return {
    page,
    close: async () => {
      assert.deepEqual(errors, [])
      await wait(1200)
      await page.locator('.controls button').last().click().catch(() => {})
      await until(() => app.exitCode !== null, '正常退出')
      await browser.close().catch(() => {})
    },
  }
}

let current
try {
  current = await start(PROJECT)
  {
    const { page } = current
    const root = page.locator('.root', { hasText: '极光天气' })
    await root.locator('.file', { hasText: 'README' }).waitFor()
    const tree = await root.innerText()
    assert.ok(tree.includes('docs') && !tree.includes('node_modules') && !tree.includes('src'), tree)
    await root.locator('[data-folder="docs"]').click()
    await root.locator('.file', { hasText: '架构' }).click()
    await page.locator('.cm-h1', { hasText: '架构' }).waitFor()
    const file = path.join(PROJECT, 'docs/架构.md')
    await page.locator('.cm-content').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('在 Windows 上写的一行')
    await until(() => fs.readFileSync(file, 'utf8') === '# 架构\r\n\r\n每十分钟取一次数据。\r\n在 Windows 上写的一行', '自动保存并保留 CRLF')
    assert.equal(await page.locator('.cm-cursorLayer').evaluate((e) => getComputedStyle(e).animationDuration), '0s', '光标常亮')
    fs.writeFileSync(path.join(PROJECT, 'docs/新增.md'), '# 新增\n')
    await root.locator('.file', { hasText: '新增' }).waitFor()
    fs.rmSync(path.join(PROJECT, 'docs/新增.md'))
    await root.locator('.file', { hasText: '新增' }).waitFor({ state: 'detached' })
    desktop('win-folder')
    console.log('通过 文件夹与磁盘对应、自动保存、光标')

    await page.keyboard.press('Control+\\')
    await until(async () => (await page.locator('.side, .list').count()) === 0, '两栏一起收起')
    await wait(500)
    desktop('win-hidden')
    await page.keyboard.press('Control+\\')
    await page.locator('.list').waitFor()
    await page.getByLabel('收起笔记列表').click()
    await page.locator('.list').waitFor({ state: 'detached' })
    await page.getByLabel('显示笔记列表').click()
    console.log('通过 侧栏与列表')

    const [bottom, area] = await page.evaluate(() => [screenY + outerHeight, screen.availTop + screen.availHeight])
    assert.ok(bottom <= area + 8, `窗口底边 ${bottom} 超出可用区域 ${area}`)
    const size = () => page.evaluate(() => [innerWidth, innerHeight, screen.width, screen.height])
    const before = await size()
    for (const leave of ['F11', 'Escape', 'button']) {
      await page.keyboard.press('F11')
      await page.locator('.zen-bar').waitFor()
      await until(async () => { const [w, h, sw, sh] = await size(); return w === sw && h === sh }, '进入全屏')
      assert.equal(await page.locator('.side, .list, .bar, .controls').count(), 0)
      if (leave === 'F11') { await wait(500); desktop('win-zen') }
      if (leave === 'button') { await page.mouse.move(300, 300); await page.mouse.move(420, 360); await page.locator('.zen-bar .exit').click() } else await page.keyboard.press(leave)
      await page.locator('.zen-bar').waitFor({ state: 'detached' })
      await until(async () => (await size()).join() === before.join(), `用 ${leave} 退出后窗口恢复原来的大小`)
      await page.locator('.side').waitFor()
    }
    console.log('通过 专注模式')

    await page.keyboard.press('Control+w')
    await page.locator('.tabs').waitFor({ state: 'detached' })
    await page.getByLabel('关闭文稿').click()
    await page.locator('.empty h2').waitFor()
    await page.locator('.side .row', { hasText: '最近打开' }).click()
    await page.locator('.note', { hasText: '湖畔的清晨' }).waitFor()
    desktop('win-recent')
    console.log('通过 关闭最后一篇、最近打开')
  }
  await current.close()

  current = await start(path.join(PROJECT, '样张.md'))
  {
    const { page } = current
    await page.locator('.root', { hasText: '极光天气' }).waitFor() // 重启后文件夹还在
    await page.locator('.cm-content', { hasText: '文字样式' }).waitFor()
    for (const id of ['github', 'github-dark', 'apple', 'paper', 'magazine', 'newsprint', 'report', 'orange', 'night', 'long']) {
      await page.keyboard.press('Control+p')
      await page.locator('.leaf.shown').waitFor()
      await page.locator(`[data-theme-id="${id === 'long' ? 'apple' : id}"]`).click()
      if (id === 'long') await page.locator('.choice button', { hasText: '长页' }).click()
      await wait(600)
      if (id === 'github') desktop('win-export')
      const file = path.join(OUT, `win-${id}.pdf`)
      await page.locator('footer .big').click()
      assert.match(saveTo(file), /^Markdown 全语法样张/, '默认文件名用文稿标题')
      const from = Date.now()
      await until(() => fs.existsSync(file) && fs.statSync(file).size > 0, `导出 ${id}`, 300)
      await page.locator('.sheet').waitFor({ state: 'detached' })
      const raw = fs.readFileSync(file).toString('latin1')
      const pages = (raw.match(/\/Type \/Page\b/g) ?? []).length
      console.log(`通过 导出 ${id}：${pages} 页，${Math.round(raw.length / 1024)} KB，${Date.now() - from} ms`)
      assert.ok(raw.startsWith('%PDF') && raw.includes('/Outlines'), '有书签')
      if (id === 'long') assert.equal(pages, 1)
    }
  }
  await current.close()
  console.log('全部通过')
} catch (e) {
  try { desktop('win-failed') } catch {}
  await current?.page.screenshot({ path: path.join(OUT, 'win-failed-page.png') }).catch(() => {})
  console.error(e)
  process.exit(1)
}
