import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { chromium, devices } from 'playwright-core'

const ROOT = path.resolve(import.meta.dirname, '../test-results/demo')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' }
const BROWSERS = [
  process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]
const LAKE = '/Users/me/我的笔记/旅行手记/湖畔的清晨.md'
const CAMP = '/Users/me/我的笔记/旅行手记/周末露营.md'
const LECTURE = '/Users/me/下载/课程讲义.md'
const PROJECT = '/Users/me/项目/极光天气'
let browser, server, url

before(async () => {
  server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (name === '/favicon.ico') return res.writeHead(204).end()
    const file = path.join(ROOT, name === '/' ? 'index.html' : name)
    if (!fs.existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file))
  }).listen(0)
  url = `http://localhost:${server.address().port}/`
  browser = await chromium.launch({ executablePath: BROWSERS.find((p) => p && fs.existsSync(p)), args: ['--no-sandbox'] })
})
after(async () => {
  await browser?.close()
  server?.close()
})

async function open(query = '', size = { width: 1360, height: 860 }) {
  const context = await browser.newContext({ viewport: size, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()))
  await page.goto(url + query)
  await page.locator('.shell, .welcome').first().waitFor()
  return page
}
const text = (page, p) => page.evaluate((p) => window.demo.files.get(p)?.text, p)
const until = async (run, message) => {
  for (let i = 0; i < 60; i++) {
    if (await run()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.fail(message)
}
const done = async (page) => {
  assert.deepEqual(page.errors, [])
  await page.context().close()
}

describe('界面', { concurrency: 4 }, () => {
test('打开笔记不改动文件，编辑后自动保存', async () => {
  const page = await open()
  const original = await text(page, LAKE)
  await page.locator('.cm-image img').waitFor()
  assert.equal(await page.locator('.cm-line', { hasText: '**' }).count(), 0, '标记应隐藏')
  assert.equal(await page.locator('.cm-block table td').count(), 8)
  await page.waitForTimeout(900)
  assert.equal(await text(page, LAKE), original)

  await page.locator('.cm-line', { hasText: '五点半' }).click()
  await page.keyboard.press('End') // 先到折行处，再到段尾
  await page.keyboard.press('End')
  await page.keyboard.type('你好')
  await until(async () => (await text(page, LAKE)).includes('**第一缕阳光**。你好'), '应自动保存')
  assert.equal((await text(page, LAKE)).replace('你好', ''), original, '其他内容逐字不变')
  await done(page)
})

test('光标靠近时显示标记，离开后隐藏', async () => {
  const page = await open()
  await page.locator('.cm-strong', { hasText: '第一缕阳光' }).click()
  assert.equal(await page.locator('.cm-line', { hasText: '**第一缕阳光**' }).count(), 1)
  await page.locator('.cm-line', { hasText: '租了一艘' }).click()
  assert.equal(await page.locator('.cm-line', { hasText: '**第一缕阳光**' }).count(), 0)
  await done(page)
})

test('在编辑和阅读视图里都能勾选任务', async () => {
  const page = await open()
  await page.locator('.cm-line', { hasText: '带上保温杯' }).locator('.check').click()
  await until(async () => (await text(page, LAKE)).includes('- [x] 带上保温杯'), '编辑视图勾选')
  await page.keyboard.press('Control+e')
  await page.locator('.reader li', { hasText: '带上保温杯' }).locator('.check').click()
  await until(async () => (await text(page, LAKE)).includes('- [ ] 带上保温杯'), '阅读视图取消')
  await page.locator('.reader li.done', { hasText: '备份' }).waitFor()
  await done(page)
})

test('格式快捷键可以来回切换，斜杠菜单能插入表格', async () => {
  const page = await open()
  await page.keyboard.press('Control+n')
  await page.locator('.cm-focused').waitFor()
  await page.waitForTimeout(80)
  await page.keyboard.type('随手记')
  await page.keyboard.press('Enter')
  await page.keyboard.type('重点')
  await page.keyboard.press('Shift+Home')
  await page.locator('.bubble').waitFor()
  await page.keyboard.press('Control+b')
  const doc = () => page.evaluate(() => [...window.demo.files].sort((a, b) => b[1].time - a[1].time)[0])
  await until(async () => (await doc())[1].text === '# 随手记\n**重点**', '加粗')
  await page.keyboard.press('Control+b')
  await until(async () => (await doc())[1].text === '# 随手记\n重点', '取消加粗')
  assert.match((await doc())[0], /随手记\.md$/, '文件名跟随标题')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/biao')
  await page.locator('.cm-tooltip-autocomplete li', { hasText: '表格' }).click()
  await page.keyboard.type('项目')
  await page.keyboard.press('Tab')
  await page.keyboard.type('数量')
  await until(async () => (await doc())[1].text.includes('| 项目 | 数量 | 列 3 |'), '表格内 Tab 跳格')
  await done(page)
})

test('全文搜索、命令和键盘选择', async () => {
  const page = await open()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('面馆')
  await page.locator('.results button', { hasText: '周末露营' }).waitFor()
  await page.keyboard.press('Enter')
  await page.locator('.note.on', { hasText: '周末露营' }).waitFor()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('shense')
  await page.locator('.results button', { hasText: '切换深色' }).waitFor()
  await page.keyboard.press('Enter')
  await until(() => page.evaluate(() => document.documentElement.dataset.theme === 'dark'), '切换深色')
  await done(page)
})

test('外部修改：未编辑时静默更新，有修改时由用户决定', async () => {
  const page = await open(`?open=${encodeURIComponent(LECTURE)}`)
  await page.locator('.cm-line', { hasText: '极限的定义' }).waitFor()
  await page.evaluate((p) => window.demo.edit(p, '# 第一讲\n\n别处改过。\n'), LECTURE)
  await page.locator('.cm-line', { hasText: '别处改过' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type('我的修改')
  await page.locator('footer', { hasText: '有未保存的修改' }).waitFor()
  await page.evaluate((p) => window.demo.edit(p, '# 第一讲\n\n又被改了。\n'), LECTURE)
  await page.locator('.banner').waitFor()
  await page.keyboard.press('Control+s')
  assert.match(await text(page, LECTURE), /又被改了/, '冲突时不覆盖')
  await page.locator('.banner button', { hasText: '用我的覆盖' }).click()
  await until(async () => (await text(page, LECTURE)).includes('别处改过。我的修改'), '确认后覆盖')
  await page.locator('.banner').waitFor({ state: 'detached' })
  await done(page)
})

test('单独打开的文件不会自动保存，关闭前询问并留有草稿', async () => {
  const page = await open(`?open=${encodeURIComponent(LECTURE)}`)
  await page.locator('.cm-line', { hasText: '极限的定义' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type('补充')
  await until(() => page.evaluate((p) => window.demo.drafts.has(p), LECTURE), '草稿')
  assert.doesNotMatch(await text(page, LECTURE), /补充/)
  await page.keyboard.press('Control+w')
  await page.locator('.ask').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.cm-line', { hasText: '极限的定义。补充' }).count(), 1, '取消后仍在')
  await page.keyboard.press('Control+w')
  await page.locator('.ask .main-action').click()
  await until(async () => (await text(page, LECTURE)).includes('极限的定义。补充'), '保存')
  await done(page)
})

test('重命名、拖到文件夹和删除', async () => {
  const page = await open()
  await page.locator('.note', { hasText: '周末露营' }).click()
  await page.locator('.name .title').click()
  await page.locator('.ask input').fill('露营计划')
  await page.keyboard.press('Enter')
  await until(async () => await text(page, CAMP.replace('周末露营', '露营计划')), '重命名')
  await page.locator('.name .title', { hasText: '露营计划' }).waitFor()
  const note = await page.locator('.note', { hasText: '周末露营' }).boundingBox()
  const folder = await page.locator('[data-folder="读书"]').boundingBox()
  await page.mouse.move(note.x + 40, note.y + 20)
  await page.mouse.down()
  await page.mouse.move(folder.x + 60, folder.y + 12, { steps: 6 })
  await page.mouse.up()
  await until(async () => await text(page, '/Users/me/我的笔记/读书/露营计划.md'), '移动')
  await page.locator('.note', { hasText: '周末露营' }).click({ button: 'right' })
  await page.locator('.menu button', { hasText: '删除' }).click()
  await until(async () => !(await text(page, '/Users/me/我的笔记/读书/露营计划.md')), '删除')
  await done(page)
})

test('版本历史能比较并恢复旧内容，恢复后可以撤销', async () => {
  const page = await open()
  const original = await text(page, LAKE)
  await page.locator('.cm-line', { hasText: '租了一艘' }).click()
  await page.keyboard.type('新增内容')
  await until(async () => (await text(page, LAKE)).includes('新增内容'), '应自动保存')
  await page.click('[aria-label="更多"]')
  await page.locator('.menu button', { hasText: '版本历史' }).click()
  await page.locator('.diff .add, .diff .del').first().waitFor()
  assert.equal(await page.locator('.sheet nav button.on').count(), 1, '应选中最近的版本')
  await page.getByRole('button', { name: '恢复这个版本' }).click()
  await until(async () => (await text(page, LAKE)) === original, '应恢复成旧内容')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+z')
  await until(async () => (await text(page, LAKE)).includes('新增内容'), '应能撤销恢复')
  await done(page)
})

test('隐藏侧栏时两栏一起收起，列表也能单独收起', async () => {
  const page = await open()
  const seen = async (side, list) => {
    await until(async () => (await page.locator('.side').count()) === side && (await page.locator('.list').count()) === list, `应为侧栏 ${side}、列表 ${list}`)
  }
  await seen(1, 1)
  await page.getByLabel('隐藏侧栏').click()
  await seen(0, 0)
  await page.getByLabel('显示侧栏').click()
  await seen(1, 1)
  await page.getByLabel('收起笔记列表').click()
  await seen(1, 0)
  await page.keyboard.press('Control+\\')
  await seen(0, 0)
  await page.keyboard.press('Control+\\')
  await seen(1, 0) // 单独收起过的列表保持收起
  await page.getByLabel('显示笔记列表').click()
  await seen(1, 1)
  await done(page)
})

test('打开文件夹：侧栏列出全部 Markdown，新建、移动和移除都对应磁盘', async () => {
  const page = await open()
  await page.locator('.row.open', { hasText: '打开文件夹' }).click()
  const root = page.locator('.root', { hasText: '极光天气' })
  await root.locator('.file', { hasText: 'README' }).waitFor()
  await page.locator('.list h2', { hasText: '极光天气' }).waitFor()
  assert.equal(await page.locator('.note').count(), 5)
  assert.equal(await root.locator('.row', { hasText: 'src' }).count(), 0, '没有 Markdown 的目录不列出来')
  await root.locator('[data-folder="docs"]').click()
  await root.locator('[data-folder="docs/接口"]').click()
  await root.locator('.file', { hasText: '预报接口' }).click()
  await page.locator('.cm-h1', { hasText: '预报接口' }).waitFor()
  await page.locator('.file.current', { hasText: '预报接口' }).waitFor()

  await page.keyboard.press('Control+n')
  await until(() => page.evaluate((r) => [...window.demo.files.keys()].some((p) => p.startsWith(`${r}/docs/接口/未命名笔记`)), PROJECT), '新建到当前文件夹')
  await page.locator('.file.current', { hasText: '未命名笔记' }).waitFor()
  await page.waitForTimeout(250) // 等展开动画停下再取位置
  const from = await root.locator('.file', { hasText: '预报接口' }).boundingBox()
  const to = await root.locator('.head').boundingBox()
  await page.mouse.move(from.x + 60, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(to.x + 80, to.y + 12, { steps: 6 })
  await page.mouse.up()
  await until(async () => await text(page, `${PROJECT}/预报接口.md`), '拖到顶层')

  await root.locator('.head .row').click({ button: 'right' })
  await page.locator('.menu button', { hasText: '从侧栏移除' }).click()
  await root.waitFor({ state: 'detached' })
  assert.ok(await text(page, `${PROJECT}/README.md`), '文件还在')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('极光')
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.results button', { hasText: 'README' }).count(), 0, '移除后不再搜索')
  await done(page)
})

test('直接打开的文件会出现在最近打开里', async () => {
  const page = await open(`?open=${encodeURIComponent(LECTURE)}`)
  await page.locator('.side .row', { hasText: '最近打开' }).click()
  const row = page.locator('.note', { hasText: '第一讲' })
  await row.waitFor()
  assert.match(await row.locator('.where').textContent(), /下载/)
  await page.keyboard.press('Control+w')
  await row.waitFor()
  await row.click()
  await page.locator('.cm-h1', { hasText: '第一讲' }).waitFor()
  await row.click({ button: 'right' })
  assert.equal(await page.locator('.menu button', { hasText: '删除' }).count(), 0, '库外的文件不提供删除')
  await page.locator('.menu button', { hasText: '从最近打开中移除' }).click()
  await row.waitFor({ state: 'detached' })
  await done(page)
})

test('只剩一篇时也能关闭', async () => {
  const page = await open()
  await page.getByLabel('关闭文稿').click()
  await page.locator('.empty h2', { hasText: '没有打开的文稿' }).waitFor()
  await page.locator('.note', { hasText: '周末露营' }).click()
  await page.getByLabel('更多').last().click()
  await page.locator('.menu button', { hasText: '关闭文稿' }).click()
  await page.locator('.empty h2').waitFor()
  await page.locator('.note', { hasText: '周末露营' }).click()
  await page.keyboard.press('Control+w')
  await page.locator('.empty h2').waitFor()
  await done(page)
})

test('专注模式只留正文，四种方式都能退出并恢复原样', async () => {
  const page = await open(`?open=${encodeURIComponent(LECTURE)}`)
  await page.locator('.note', { hasText: '周末露营' }).click({ button: 'middle' })
  await page.locator('.tabs').waitFor()
  const normal = async () => {
    await page.locator('.zen-bar').waitFor({ state: 'detached' })
    for (const s of ['.side', '.list', '.bar', '.tabs', 'footer']) assert.ok(await page.locator(s).first().isVisible(), `${s} 应恢复`)
  }
  const enter = async (how) => {
    await how()
    await page.locator('.zen-bar').waitFor()
    for (const s of ['.side', '.list', '.bar', '.tabs', '.controls']) assert.equal(await page.locator(s).count(), 0, `${s} 应隐藏`)
  }
  const key = () => page.keyboard.press('F11')
  await enter(key)
  await key()
  await normal()
  await enter(async () => {
    await page.getByLabel('更多').last().click()
    await page.locator('.menu button', { hasText: '专注模式' }).click()
  })
  await page.mouse.move(300, 300)
  await page.mouse.move(420, 360)
  await page.getByRole('button', { name: '退出专注' }).click()
  await normal()
  await enter(key)
  await page.keyboard.press('Control+f')
  await page.locator('.find input').first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.zen-bar').count(), 1, '先收起查找条')
  await page.keyboard.press('Escape')
  await normal()
  await enter(key)
  await page.keyboard.press('Control+w')
  await page.keyboard.press('Control+w')
  await page.locator('.empty h2').waitFor()
  assert.equal(await page.locator('.zen-bar').count(), 0, '没有文稿时自动退出')
  await done(page)
})

test('光标默认常亮，可以在设置里改成闪烁', async () => {
  const page = await open()
  await page.locator('.cm-line', { hasText: '五点半' }).click()
  const blink = () => page.locator('.cm-cursorLayer').evaluate((e) => getComputedStyle(e).animationDuration)
  assert.equal(await blink(), '0s')
  await page.keyboard.press('Control+,')
  await page.locator('.sheet nav button', { hasText: '编辑' }).click()
  await page.getByRole('switch', { name: '光标闪烁' }).click()
  await until(async () => (await blink()) === '1.2s', '打开闪烁')
  await done(page)
})

test('导出 PDF：九种风格、纸张、目录和全部语法', async () => {
  const page = await open('?theme=dark')
  const sample = `---
title: 样张
author: 小帆
date: 2026-12-31
---

## 文字

==高亮== ++下划线++ H~2~O x^2^ :rocket: <span style="color:red;position:fixed">红字</span> [跳转](#表格)

术语
: 解释

## 表格

| 左 | 右 |
| :-- | --: |
| 甲 | 12.00 |

> [!TIP] 小标题
> 提示

::: warning
注意
:::

\`\`\`js
const a = 1
\`\`\`

$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`

![湖面](./assets/morning.jpg)

![没有](./nothing.png)

<details><summary>更多</summary>内容</details>

\\newpage

最后[^1]

[^1]: 脚注
`
  await page.evaluate(([p, t]) => window.demo.edit(p, t), [LAKE, sample])
  await page.keyboard.press('Control+p')
  await page.frameLocator('.leaf iframe').locator('h1', { hasText: '样张' }).waitFor()
  assert.equal(await page.locator('[data-theme-id]').count(), 9)
  await page.getByRole('switch', { name: '目录' }).click()
  const save = async () => {
    await page.evaluate(() => (window.exported = null))
    await page.locator('footer .big').click()
    await page.waitForFunction(() => window.exported)
    await page.locator('.sheet').waitFor({ state: 'detached' })
    return page.evaluate(() => window.exported)
  }
  const { html, paper, name } = await save()
  assert.equal(name, '样张')
  assert.deepEqual([paper.width, paper.height, paper.margin], [210, 297, [19, 18, 20, 18]])
  for (const [want, why] of [
    [/<mark>高亮<\/mark>/, '高亮'], [/<ins>下划线<\/ins>/, '下划线'], [/<sub>2<\/sub>/, '下标'], [/<sup>2<\/sup>/, '上标'], [/🚀/u, '表情'],
    [/style="color:red"/, '保留颜色并去掉定位'], [/<dt>术语<\/dt>/, '定义列表'], [/text-align:right/, '表格对齐'], [/class="alert tip" data-label="小标题"/, '提示框标题'],
    [/class="alert warning"/, '容器'], [/tok-keyword/, '代码高亮'], [/delimsizing/, '公式'], [/KaTeX_Size3;[^}]*src:url\(data:font\/woff2/, '公式字体齐全'], [/<svg/, '图表'],
    [/src="data:image\/jpeg;base64/, '图片内嵌'], [/图片：没有/, '缺图有说明'], [/<details open/, '折叠内容展开'], [/class="page-break"/, '分页'], [/class="footnotes"/, '脚注'],
    [/<nav class="toc"><a href="#/, '目录'], [/class="by">小帆　·　2026-12-31/, '题头'], [/id="表格"/, '标题锚点'], [/counter\(page\)/, '页码'],
  ]) assert.match(html, want, why)
  assert.doesNotMatch(html, /<script|data-line|position:fixed|footnote-backref|blob:/)

  // 真正转成 PDF：每套风格都要能排出内容，长页只有一张
  // 用单独的窗口，否则主页面会退到后台，被浏览器限速
  const other = await browser.newContext()
  const pdf = await other.newPage()
  const cdp = await other.newCDPSession(pdf)
  const print = async ({ html }, name) => {
    await pdf.setContent(html)
    await pdf.evaluate(() => Promise.all([...document.fonts].map((f) => f.load().catch(() => 0)).concat([...document.images].map((i) => i.decode().catch(() => 0)))).then(() => 1)) // 与 pdf.rs 一致
    const r = await cdp.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, generateDocumentOutline: true, generateTaggedPDF: true })
    fs.mkdirSync(path.join(ROOT, '../pdf'), { recursive: true })
    fs.writeFileSync(path.join(ROOT, '../pdf', `${name}.pdf`), Buffer.from(r.data, 'base64')) // 留下来供查看
    const raw = Buffer.from(r.data, 'base64').toString('latin1')
    return { size: raw.length, pages: (raw.match(/\/Type \/Page\b/g) ?? []).length, outline: raw.includes('/Outlines') }
  }
  for (const id of ['github', 'github-dark', 'apple', 'paper', 'magazine', 'newsprint', 'report', 'orange', 'night']) {
    await page.keyboard.press('Control+p')
    await page.locator(`[data-theme-id="${id}"]`).click()
    await page.frameLocator('.leaf iframe').locator(`html.theme-${id}`).waitFor()
    const r = await print(await save(), id)
    assert.ok(r.size > 20_000 && r.pages >= 2 && r.outline, `${id} ${JSON.stringify(r)}`)
  }
  await page.keyboard.press('Control+p')
  await page.locator('.choice button', { hasText: '长页' }).click()
  await page.waitForTimeout(150)
  const long = await save()
  assert.ok(long.paper.height > 200, `长页高度 ${long.paper.height}`)
  assert.equal((await print(long, 'long')).pages, 1, '长页只有一张')
  await other.close()
  await done(page)
})

test('手机：专注模式不遮正文，导出撑满纸宽且标题不与下文分开', async () => {
  const context = await browser.newContext({ ...devices['iPhone 14 Pro'], defaultBrowserType: undefined })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  await page.goto(url)
  await page.locator('.note', { hasText: '湖畔的清晨' }).tap()
  // 专注模式里正文不钻到按钮下面
  await page.getByLabel('更多').last().tap()
  await page.locator('.menu button', { hasText: '专注模式' }).tap()
  const bar = await page.locator('.zen-bar').boundingBox()
  const heading = await page.locator('.cm-h1').first().boundingBox()
  assert.ok(heading.y >= bar.y + bar.height, `标题 ${heading.y}，按钮底边 ${bar.y + bar.height}`)
  await page.locator('.zen-bar .exit').tap()
  await page.locator('.zen-bar').waitFor({ state: 'detached' })
  const save = async (long) => {
    await page.evaluate(() => (window.exported = null))
    await page.getByLabel('分享与导出').tap()
    await page.locator('.menu button', { hasText: '导出 PDF' }).tap()
    await page.locator('.leaf.shown').waitFor()
    if (long) await page.locator('.choice button', { hasText: '长页' }).tap()
    await page.locator('footer .big').tap()
    await page.waitForFunction(() => window.exported)
    await page.locator('.sheet').waitFor({ state: 'detached' })
    return page.evaluate(() => window.exported)
  }
  const { html, paper } = await save(false)
  assert.match(html, /html\{min-width:210mm\}/)
  assert.match(html, /body\{padding:0 18mm\}/)
  assert.match(html, /@page\{size:210mm 297mm;margin:0;/)
  assert.deepEqual(paper.margin, [19, 18, 20, 18])
  assert.match(html, /<div class="keep bound"><h2[^>]*>在水面上<\/h2>\s*<p>/)
  assert.match(html, /class="table[^"]* keep"/)
  assert.deepEqual([...html.matchAll(/<h[23][^>]* data-no="([\d.]+)"/g)].map((m) => m[1]).slice(0, 3), ['1', '2', '3'], '章节编号连续')
  const long = await save(true)
  assert.doesNotMatch(long.html, /body\{padding:0 /)
  assert.ok(long.paper.height > 200)
  await page.evaluate(([p]) => window.demo.edit(p, '# 词表\n\n术语\n: 解释\n: 又一条\n'), [LAKE])
  await page.locator('.cm-content', { hasText: '词表' }).waitFor()
  const terms = (await save(false)).html
  assert.match(terms.slice(terms.indexOf('<dl')), /^<dl>\s*<div class="keep"><dt>术语<\/dt><dd>解释<\/dd><\/div>\s*<dd>又一条/)
  await done(page)
})

test('同步冲突可以并排比较并保留两份', async () => {
  const page = await open()
  await page.locator('.status').click()
  await page.getByPlaceholder('用户名/仓库名').fill('me/notes')
  await page.getByPlaceholder('github_pat_…').fill('bad')
  await page.keyboard.press('Enter')
  await page.locator('.bad', { hasText: '令牌无效' }).waitFor()
  await page.getByPlaceholder('github_pat_…').fill('good')
  await page.keyboard.press('Enter')
  await page.locator('.toast button', { hasText: '查看' }).click()
  await page.locator('.theirs', { hasText: '八点' }).waitFor()
  await page.locator('.mine', { hasText: '七点' }).waitFor()
  await page.locator('button', { hasText: '两份都保留' }).click()
  await until(async () => (await text(page, CAMP.replace('.md', ' (云端副本).md')))?.includes('八点'), '保留副本')
  assert.match(await text(page, CAMP), /七点/)
  await done(page)
})

test('外部内容不能执行脚本或偷偷联网', async () => {
  const page = await open()
  const requests = []
  page.on('request', (r) => !r.url().startsWith(url) && !r.url().startsWith('blob:') && requests.push(r.url()))
  await page.evaluate((p) => window.demo.edit(p, `# 测试\n\n<img src=x onerror="window.pwned=1"><script>window.pwned=1</script><iframe src="https://example.com"></iframe>\n\n<div style="position:fixed;inset:0">x</div>\n\n[点我](javascript:window.pwned=1) ![远程](https://example.com/a.png)\n`), LAKE)
  await page.keyboard.press('Control+e')
  await page.locator('.reader h1', { hasText: '测试' }).waitFor()
  await page.locator('.reader .no-image', { hasText: '点按加载' }).waitFor()
  assert.equal(await page.locator('.reader script, .reader iframe, .reader [style*=fixed], .reader [onerror], .reader a[href^=javascript]').count(), 0)
  assert.equal(await page.evaluate(() => window.pwned), undefined)
  assert.deepEqual(requests, [])
  await done(page)
})

test('公式、图表、代码高亮与导出', async () => {
  const page = await open()
  await page.locator('.note', { hasText: '公式、图表与代码' }).click()
  await page.keyboard.press('Control+e')
  await page.locator('.reader .katex').first().waitFor()
  await page.locator('.reader .diagram svg').waitFor()
  await page.locator('.reader pre .tok-keyword').first().waitFor()
  assert.equal(await page.locator('.reader .alert.tip').count(), 1)
  await page.getByLabel('分享与导出').click()
  await page.locator('.menu button', { hasText: '导出 HTML' }).click()
  await page.locator('.leaf.shown').waitFor()
  await page.locator('footer .big').click()
  await until(() => page.evaluate(() => !!window.exported), '导出')
  const { html, paper } = await page.evaluate(() => window.exported)
  assert.equal(paper, null)
  assert.match(html, /class="katex"/)
  assert.match(html, /<svg/)
  assert.doesNotMatch(html, /data-line|<script/)
  await done(page)
})

test('窄窗口、首次使用和十万字长文', async () => {
  const small = await open('', { width: 480, height: 760 })
  await small.locator('.list .note', { hasText: '湖畔' }).click()
  await small.locator('.cm-content').waitFor()
  assert.equal(await small.locator('.list').count(), 0, '一次只看一栏')
  await small.getByLabel('返回笔记列表').click()
  await small.getByLabel('返回文件夹').click()
  await small.locator('.side .row', { hasText: '星标' }).click()
  await small.locator('.list h2', { hasText: '星标' }).waitFor()
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await done(small)

  const fresh = await open('?welcome')
  await fresh.locator('button', { hasText: '开始使用' }).click()
  await fresh.locator('.cm-h1', { hasText: '欢迎使用 MarkdownXF' }).waitFor()
  assert.equal(await fresh.locator('.note').count(), 3)
  await done(fresh)

  const page = await open()
  await page.evaluate((p) => window.demo.edit(p, '# 长文\n\n' + '推开木屋的门，**湖面**还浮着一层薄雾。\n\n'.repeat(6000)), LAKE)
  await page.locator('.cm-h1', { hasText: '长文' }).waitFor()
  await page.locator('.cm-line', { hasText: '推开' }).first().click()
  const ms = await page.evaluate(async () => {
    const start = performance.now()
    for (let i = 0; i < 20; i++) {
      document.execCommand('insertText', false, '字')
      await new Promise(requestAnimationFrame)
    }
    return (performance.now() - start) / 20
  })
  console.log(`长文输入每字 ${ms.toFixed(1)} ms`)
  assert.ok(ms < 60)
  await done(page)
})
})
