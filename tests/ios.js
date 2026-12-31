// 在模拟器里的真实应用中运行，由 tests/ios.sh 注入。每个「截图」行之后等外面拍好再继续。
void (async () => {
  const say = (s) => (window.probe ??= []).push(s)
  const wait = (t) => new Promise((r) => setTimeout(r, t))
  const $ = (css, text = '') => [...document.querySelectorAll(css)].find((e) => e.textContent.includes(text))
  // 云端的模拟器有时整个停住几十秒，所以既要时间到，也要真的查够次数才算失败
  const until = async (run, what, seconds = 15) => {
    const end = Date.now() + seconds * 1000
    for (let i = 0; i < seconds * 10 || Date.now() < end; i++) {
      const v = await run()
      if (v) return v
      await wait(100)
    }
    throw Error(`等不到：${what}`)
  }
  const tap = async (css, text = '') => (await until(() => $(css, text), `${css} ${text}`)).click()
  const shot = async (name) => {
    await wait(2500)
    window.probeAck = false
    say(`截图 ${name}`)
    for (let i = 0; i < 1200 && !window.probeAck; i++) await wait(100)
  }
  const theme = '@THEME@'
  let opened = performance.now()
  let beat = Date.now()
  setInterval(() => {
    const now = Date.now()
    if (now - beat > 2000) say(`停顿 页面 ${now - beat} ms，止于 ${now % 10_000_000}`)
    beat = now
  }, 100)
  try {
    addEventListener('error', (e) => say(`脚本错误 ${e.message}`))
    if (theme === 'github') {
      await until(() => $('.note', '全语法样张'), '列出「文件」里的文稿')
      await shot('列表')
      await tap('[aria-label="返回文件夹"]')
      await until(() => $('.root', 'MarkdownXF') && $('[data-folder="docs"]'), '文件夹')
      await shot('文件夹')
      await tap('.row', '全部笔记')
      await tap('.note', '架构')
      await until(() => $('.cm-h1', '架构'), '打开文稿')
      const editor = $('.cm-content')
      editor.focus()
      getSelection().selectAllChildren(editor)
      getSelection().collapseToEnd()
      document.execCommand('insertText', false, '手机上写的一行')
      await until(() => $('.cm-content', '手机上写的一行'), '输入')
      await shot('编辑')
      editor.blur()
      await tap('[aria-label="更多"]')
      await tap('.menu button', '专注模式')
      await until(() => $('.zen-bar') && !$('.bar'), '进入专注')
      if ($('.cm-h1').getBoundingClientRect().top < $('.zen-bar').getBoundingClientRect().bottom) throw Error('专注模式的标题被按钮或状态栏挡住')
      await shot('专注')
      await tap('.zen-bar .exit')
      await until(() => !$('.zen-bar') && $('.bar'), '退出专注')
      say('通过 列表、文件夹、编辑、专注')
      await tap('[aria-label="返回笔记列表"]')
      opened = performance.now()
      await tap('.note', '全语法样张')
    }
    await until(() => $('.cm-content', '文字样式'), '打开样张')
    say(`打开样张 ${Math.round(performance.now() - opened)} ms`)
    for (let i = 0; theme === 'github' && i < 3; i++) {
      await tap('[aria-label="返回笔记列表"]')
      await tap('.note', '架构')
      await until(() => $('.cm-content', '客户端每十分钟'), '再开架构')
      await tap('[aria-label="返回笔记列表"]')
      const again = performance.now()
      await tap('.note', '全语法样张')
      await until(() => $('.cm-content', '文字样式'), '再开样张')
      say(`再次打开样张 ${Math.round(performance.now() - again)} ms`)
    }
    await tap('[aria-label="分享与导出"]')
    await tap('.menu button', '导出 PDF')
    await until(() => $('.leaf.shown'), '预览')
    await tap(`[data-theme-id="${theme === 'long' ? 'apple' : theme}"]`)
    if (theme === 'long') await tap('.choice button', '长页')
    await wait(800)
    if (theme === 'github') await shot('导出')
    const from = performance.now()
    await tap('footer .big')
    await until(() => !$('.sheet') || $('.sheet .error'), '导出结束', 60)
    if ($('.sheet .error')) throw Error($('.sheet .error').textContent)
    say(`通过 导出 ${theme} ${Math.round(performance.now() - from)} ms`)
    if (theme === 'github') await shot('分享')
  } catch (e) {
    say(`失败 ${e.message}；界面：${document.body.innerText.replace(/\s+/g, ' ').slice(0, 400)}`)
    await shot('失败')
  }
  say('结束')
})()
