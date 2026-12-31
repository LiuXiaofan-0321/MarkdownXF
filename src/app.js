import {EditorView,keymap,drawSelection} from '@codemirror/view'
import {EditorState} from '@codemirror/state'
import {defaultKeymap,history,historyKeymap} from '@codemirror/commands'
import {markdown} from '@codemirror/lang-markdown'
import {syntaxHighlighting,defaultHighlightStyle} from '@codemirror/language'
import {searchKeymap} from '@codemirror/search'
import MarkdownIt from 'markdown-it'
import {createElement, Star, Folder, FolderOpen, Search, SquarePen, PanelLeft, Cloud,
  ChevronDown, ChevronRight, ChevronLeft, Smartphone, Settings2, Columns2, BookOpen,
  PenLine, Share, Ellipsis, List, X, Clock3, FileText, Files, Check, CalendarDays,
  Bold, Italic, Heading2, ListTodo, Code, Quote, Link, Monitor, Moon, Sun, Plus,
  Maximize, Type, ArrowDownToLine, CircleCheck, Laptop} from 'lucide'
import {samples} from './notes'
import {landscape} from './landscape'
import css from './style.css'

const icons = {Star, Folder, FolderOpen, Search, SquarePen, PanelLeft, Cloud,
  ChevronDown, ChevronRight, ChevronLeft, Smartphone, Settings2, Columns2, BookOpen,
  PenLine, Share, Ellipsis, List, X, Clock3, FileText, Files, Check, CalendarDays,
  Bold, Italic, Heading2, ListTodo, Code, Quote, Link, Monitor, Moon, Sun, Plus,
  Maximize, Type, ArrowDownToLine, CircleCheck, Laptop}
const $ = s=>document.querySelector(s)
const $$ = s=>Array.from(document.querySelectorAll(s))
const style=document.createElement('style')
style.textContent=css
document.head.append(style)
const app=$('#app'), article=$('article'), reader=$('#reader'), dialog=$('dialog')
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=name=>createElement(icons[name]).outerHTML
for(const e of $$('[data-i]')){
  e.innerHTML=icon(e.dataset.i)
  if(e.title)e.setAttribute('aria-label',e.title)
}
const btn=(a,i,t,cls='')=>`<button data-a="${a}" class="row ${cls}">${icon(i)}${t}</button>`
let note=samples[0], mode='read', opened=new Set([note.folder]),filter='', recent=[1,4,2],
    phone=false, toc=true, focused=false, theme='auto', size=17, timer, paint, cover, nextId=100
const notes=[...samples], editors=new Map()
function notify(msg){
  clearTimeout(timer)
  $('output').textContent=msg
  $('output').hidden=false
  timer=setTimeout(()=>$('output').hidden=true,3200)
}
function popup(title,html) {
  $('dialog strong').textContent=title
  $('#content').innerHTML=html
  if(!dialog.open)dialog.showModal()
}
function item(n) {
  return btn('doc-'+n.id,'FileText',`<span>${esc(n.name)}</span>`,n===note?'active':'')
}
function sidebar(){
  const query=$('#search').value.toLowerCase().trim()
  $('#views').innerHTML=[['all','Files','全部笔记'],['recent','Clock3','最近打开'],['stars','Star','星标笔记']]
    .map(([a,i,t])=>btn(a,i,t,filter===a&&!query?'selected':'')).join('')
  const tree=$('#tree')
  if(filter || query) {
    const list=query?notes.filter(n=>(n.name+n.text+n.tags.join(' ')).toLowerCase().includes(query)):
      filter==='stars'?notes.filter(n=>n.star):filter==='recent'?recent.map(id=>notes.find(n=>n.id===id)):notes
    tree.innerHTML=`<h4>${query?'搜索结果':({all:'全部笔记',stars:'星标笔记',recent:'最近打开'})[filter]} · ${list.length}<button data-a="clear">文件夹</button></h4>`+
      (list.map(item).join('')||'<p>暂无笔记</p>')
    return
  }
  tree.innerHTML=`<h4>文件夹<button title="新建笔记" data-a="new">${icon('Plus')}</button></h4>`+
    [...new Set(notes.map(n=>n.folder))].map((folder,k)=>{
      const expanded=opened.has(folder)
      const list=notes.filter(n=>n.folder===folder)
      return `<button class="row folder" data-a="folder-${k}">${icon(expanded?'ChevronDown':'ChevronRight')}${icon(expanded?'FolderOpen':'Folder')}${esc(folder)}<small>${list.length}</small></button>`+
       (expanded?' <div class="children">'+list.map(item).join('')+'</div>':'')
    }).join('')+`<h4>标签</h4>`+['旅行','摄影','产品','阅读'].map((tag,i)=>`<button class="row tag" data-a="tag-${tag}"><b style="background:${['#54af8b','#fa9c49','#689ef2','#b291e9'][i]}"></b>${tag}</button>`).join('')
}
const md=new MarkdownIt({html:false,linkify:false})
md.renderer.rules.list_item_open=(tokens,i,options,env,renderer)=>{
  tokens[i].attrSet('data-line',String(tokens[i].map[0]+1))
  return renderer.renderToken(tokens,i,options)
}
md.renderer.rules.image=(tokens,i)=>{
  const t=tokens[i],alt=esc(t.content)
  if(note.art && t.attrGet('src')==='./assets/morning.jpg'){
    cover??=landscape()
    return `<img class="cover" alt="${alt}" src="${cover}">`
  }
  return `<span class="placeholder">[图片 · ${alt||'未加载'}]</span>`
}
const linkOpen=md.renderer.rules.link_open
md.renderer.rules.link_open=(tokens,i,options,env,renderer)=>{
  const t=tokens[i],url=t.attrGet('href')||''
  if(!/^(https?:\/\/|#)/i.test(url)) t.attrSet('href','#')
  if(!url.startsWith('#')){
    t.attrSet('target','_blank')
    t.attrSet('rel','noopener noreferrer')
  }
  return linkOpen?linkOpen(tokens,i,options,env,renderer):renderer.renderToken(tokens,i,options)
}
function render(){
  clearTimeout(paint)
  if(mode==='edit')return
  article.innerHTML=md.render(note.text)
  if(!note.text.trim()) article.innerHTML='<p class="placeholder">这篇笔记还是空的。切换到编辑模式开始写作。</p>'
  const h=article.querySelector('h1')
  if(h && note.date) h.insertAdjacentHTML('afterend',`<div class="meta">${icon('CalendarDays')}${note.date}${note.tags.map(t=>'<span>'+esc(t)+'</span>').join('')}</div>`)
  const heads=Array.from(article.querySelectorAll('h1,h2,h3'))
  $('#toc').innerHTML=heads.length>1?`<h4>大纲</h4>`+heads.map((el,i)=>{
    el.id='h'+i
    return `<button data-a="go-${i}" class="${el.localName}">${esc(el.textContent)}</button>`
  }).join(''):''
  for(const li of article.querySelectorAll('li')){
    const text=(li.firstElementChild?.tagName==='P'?li.firstElementChild:li).firstChild
    if(text?.nodeType!==3||!/^\[[ xX]\] /.test(text.data))continue
    const done=text.data[1]!==' '
    text.data=text.data.slice(4)
    li.classList.add('task')
    const box=document.createElement('input')
    box.type='checkbox';box.checked=done
    box.setAttribute('aria-label',text.data)
    box.onchange=()=>{
      const v=editor(), line=v.state.doc.line(Number(li.dataset.line))
      const match=line.text.match(/^\s*(?:[-+*]|\d+[.)])\s+\[[ xX]\] /)
      if(!match){box.checked=done;return}
      const from=line.from+match[0].length-3
      v.dispatch({changes:{from,to:from+1,insert:box.checked?'x':' '}})
    }
    text.before(box)
  }
  track()
}
function track(){
  const y=reader.getBoundingClientRect().top+80
  let active=0
  article.querySelectorAll('h1,h2,h3').forEach((h,i)=>{if(h.getBoundingClientRect().top<=y)active=i})
  $$('#toc button').forEach((b,i)=>b.classList.toggle('current',i===active))
}
reader.onscroll=track
function status(){
  $('#local').innerHTML=icon(note.changed?'PenLine':'CircleCheck')+(note.changed?'内存草稿 · 请导出保存':note.external?'已打开副本':'示例笔记')
  $('#count').textContent=note.text.replace(/\s/g,'').length+' 字符'
}
function editor(){
  if(!editors.has(note)){
    const doc=note
    const view=new EditorView({doc:doc.text,extensions:[
      EditorState.lineSeparator.of(doc.text.includes('\r\n')&&!/(?<!\r)\n/.test(doc.text)?'\r\n':'\n'),
      history(),keymap.of([...defaultKeymap,...historyKeymap,...searchKeymap]),
      markdown(),syntaxHighlighting(defaultHighlightStyle),EditorView.lineWrapping,drawSelection(),
      EditorView.contentAttributes.of({'aria-label':'Markdown 源码'}),
      EditorView.updateListener.of(u=>{
        if(!u.docChanged)return
        doc.text=u.state.sliceDoc()
        doc.changed=true
        if(note===doc){
          status()
          clearTimeout(paint)
          paint=setTimeout(render,140)
        }
      })
    ]})
    editors.set(note,view)
  }
  return editors.get(note)
}
const formats=[
  ['Heading2','二级标题','## ',''],['Bold','粗体','**','**'],['Italic','斜体','*','*'],
  ['Quote','引用','> ',''],['ListTodo','任务','- [ ] ',''],['Code','代码','`','`'],['Link','链接','[','](https://)']
]
$('#tools').innerHTML=formats.map(([i,t],k)=>`<button title="${t}" data-a="format-${k}">${icon(i)}</button>`).join('')
function format(k){
  const v=editor(),{from,to}=v.state.selection.main
  const [,label,before,after]=formats[k]
  const value=v.state.sliceDoc(from,to)||label
  const start=from+before.length
  v.dispatch({changes:{from,to,insert:before+value+after},selection:{anchor:start,head:start+value.length}})
  v.focus()
}
function display(next){
  mode=next==='split' && app.clientWidth<800?'edit':next
  app.dataset.mode=mode
  app.classList.toggle('outline',toc)
  app.classList.toggle('focus',focused)
  for(const b of $$('#modes button'))b.setAttribute('aria-pressed',String(b.dataset.a===mode))
  $('[data-a=favorite]').setAttribute('aria-pressed',String(!!note.star))
  $('#crumb').innerHTML=`<span>${esc(note.folder)}${icon('ChevronRight')}</span><b>${esc(note.name)}</b>`
  if(mode!=='read'){
    const v=editor()
    if(v.dom.parentElement!==$('#source'))$('#source').replaceChildren(v.dom)
    v.requestMeasure()
    v.focus()
  }
  status()
  render()
}
function select(n,next='read'){
  note=n
  recent=[n.id,...recent.filter(id=>id!==n.id)]
  opened.add(n.folder)
  app.classList.remove('drawer')
  sidebar()
  display(next)
  reader.scrollTop=0
}
function download(){
  const data=new Blob([(note.bom?'\ufeff':'')+note.text],{type:'text/markdown;charset=utf-8'})
  const el=document.createElement('a')
  el.href=URL.createObjectURL(data)
  el.download=note.external?note.filename:note.name+'.md'
  el.click()
  setTimeout(()=>URL.revokeObjectURL(el.href),30000)
  notify(note.art?'已请求导出 Markdown，示例插画仅供预览':'已请求下载副本，请检查下载位置')
}
async function loadFiles(files){
  for(const file of files){
    try {
      if(!/\.(md|markdown|mdown|mkd|txt)$/i.test(file.name)||file.size>2097152) throw Error()
      const bytes=new Uint8Array(await file.arrayBuffer())
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      if(text.includes('\0'))throw Error()
      const n={id:nextId++,name:file.name,filename:file.name,folder:'本地文件',tags:[],text,external:true,
        bom:bytes[0]===239&&bytes[1]===187&&bytes[2]===191}
      notes.push(n)
      action('clear')
      select(n)
    }catch{notify('原型支持 2 MB 以内的 UTF-8 Markdown 或文本文件')}
  }
}
$('#files').onchange=async e=>{await loadFiles([...e.target.files]);e.target.value=''}
document.ondragover=e=>e.preventDefault()
document.ondrop=e=>{e.preventDefault();loadFiles([...e.dataTransfer.files])}
$('#search').oninput=sidebar
$('#search').onkeydown=e=>{if(e.key==='Enter')$('#tree [data-a^=doc]')?.click()}
function settings(){
  popup('外观设置',`<div class="choices">${[['auto','Monitor','系统'],['light','Sun','浅色'],['dark','Moon','深色']].map(([a,i,t])=>btn('theme-'+a,i,t,theme===a?'active':'')).join('')}</div><label>正文字号　<em>${size} px</em><input type="range" min="14" max="24" value="${size}"></label>`)
  $('dialog input').oninput=e=>{
    size=Number(e.target.value)
    $('dialog em').textContent=size+' px'
    app.style.setProperty('--size',size+'px')
  }
}
function create(){
  popup('新建笔记',`<label>标题<input id="title" maxlength="80" placeholder="未命名笔记" autocomplete="off"></label><label>位置<select>${[...new Set(['我的笔记',...notes.map(n=>n.folder)])].filter(f=>f!=='本地文件').map(f=>'<option>'+esc(f)+'</option>').join('')}</select></label>${btn('create','Plus','创建笔记','active')}`)
  $('#title').focus()
  $('#title').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)action('create')}
}
function action(a){
  const [kind,key]=a.split('-')
  if(kind!=='theme'&&kind!=='create')dialog.close()
  if(['edit','split','read'].includes(a))display(a)
  else if(['recent','stars','all','clear'].includes(a)){
    filter=filter===a||a==='clear'?'':a
    $('#search').value=''
    sidebar()
  }else switch(kind){
    case 'tag': $('#search').value=key;sidebar();break
    case 'folder': {
      const folder=[...new Set(notes.map(n=>n.folder))][+key]
      if(opened.has(folder))opened.delete(folder)
      else opened.add(folder)
      sidebar();break
    }
    case 'doc': select(notes.find(n=>n.id===+key));break
    case 'open': $('#files').click();break
    case 'save': download();break
    case 'new': create();break
    case 'create':{
      const name=$('#title').value.trim()||'未命名笔记'
      const folder=$('dialog select').value
      const n={id:nextId++,name,folder,text:'# '+name+'\n\n',tags:[],changed:true}
      notes.push(n);dialog.close();action('clear');select(n,'edit')
      editor().dispatch({selection:{anchor:n.text.length}})
      break
    }
    case 'go': $('#h'+key).scrollIntoView({block:'start'});break
    case 'outline': toc=!toc;display(mode);break
    case 'focus':focused=!focused;display(mode);break
    case 'favorite':note.star=!note.star;sidebar();display(mode);break
    case 'format':format(+key);break
    case 'theme':theme=key;document.documentElement.dataset.theme=theme;settings();break
    case 'side':case 'back':
      if(focused){focused=false;display(mode)}
      if(phone||innerWidth<=980)app.classList.toggle('drawer')
      else app.classList.toggle('collapsed')
      break
    case 'phone':
      phone=!phone
      document.body.classList.toggle('phone',phone)
      app.classList.remove('drawer','collapsed')
      focused=false;display(mode);break
    case 'settings': settings();break
    case 'sync':
      popup('同步方案 · 设计预览',`<div class="sync">${icon('Laptop')}<span>····</span>${icon('Cloud')}<span>····</span>${icon('Smartphone')}</div><p>计划使用 GitHub 私有仓库，在 Windows 与 iPhone 间同步指定笔记库。离线编辑先保存在设备上，两端改到同一段时保留两个版本。</p><p>此原型没有连接账号，也不会上传文件。所有改动只保留到页面关闭，请导出 Markdown 副本。</p>`+btn('conflict','Columns2','演示两端编辑冲突','active'));break
    case 'conflict':
      popup('同一段有两处修改', '<p>演示 · 周末露营清单.md</p><section><b>Windows</b>周六 6 点在北岸集合。</section><section><b>iPhone</b>周六 8 点在北岸集合。</section>'+btn('both','Files','保留两份','active')+btn('merge','PenLine','手动合并'));break
    case 'both':
      popup('保留两份 · 演示','<section>周末露营清单.md<br>周末露营清单 (iPhone 副本).md</section><p>实际同步时会保留两个文件。本次演示没有写入文件。</p>'+btn('close','Check','完成'));break
    case 'merge':
      popup('合并预览 · 演示','<p>电脑写了 6 点，手机写了 8 点。请编辑最终行。</p><input aria-label="合并结果" value="周六 8 点在北岸集合。">'+btn('merged','Check','查看结果','active'));break
    case 'merged':
      popup('合并结果 · 演示','<section>'+esc($('#content input').value)+'</section><p>实际同步时会保留合并前的版本。本次演示没有写入文件。</p>'+btn('close','Check','完成'));break
    case 'more':popup('笔记操作',btn('new','SquarePen','新建笔记')+btn('open','FolderOpen','打开文件')+btn('save','ArrowDownToLine','导出 Markdown 副本')+
      btn('focus','Maximize',focused?'退出专注模式':'专注模式')+btn('settings','Type','外观设置')+btn('sync','Cloud','同步方案')+
      (innerWidth>700?btn('phone',phone?'Monitor':'Smartphone',phone?'返回桌面布局':'预览 iPhone 布局'):'')+'<p>原型仅在内存中编辑，关闭前请导出。</p>');break
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-a]')
  if(b)action(b.dataset.a)
  if(e.target===dialog)dialog.close()
})
window.onkeydown=e=>{
  if(e.isComposing||dialog.open)return
  if(e.key==='Escape'){
    if(focused)action('focus')
    app.classList.remove('drawer')
    if($('#search').value)action('clear')
  }
  if(!e.ctrlKey&&!e.metaKey)return
  const a={o:'open',s:'save',n:'new',k:'search',b:'format-1',i:'format-2'}[e.key.toLowerCase()]
  if(!a||(a.startsWith('format')&&mode==='read'))return
  e.preventDefault()
  if(a==='search'){
    focused=false;app.classList.remove('focus','collapsed')
    if(phone||innerWidth<=980)app.classList.add('drawer')
    $('#search').focus()
  }else action(a)
}
window.onbeforeunload=e=>{
  if(notes.some(n=>n.changed)){e.preventDefault();e.returnValue=true}
}
window.onresize=()=>{
  if(innerWidth<=700&&phone)action('phone')
  if(app.clientWidth<800&&mode==='split')display('edit')
}
select(note)
