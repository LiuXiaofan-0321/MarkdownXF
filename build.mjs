import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'

const {outputFiles:[js]} = await build({
  entryPoints:['src/app.js'],bundle:true,minify:true,write:false,target:'es2022',
  legalComments:'inline',charset:'utf8',loader:{'.css':'text'}
})
const html = await readFile('src/index.html','utf8')
await writeFile('MarkdownXF.html', html.replace('/* APP */', () => js.text.replaceAll(/<\/script/gi,'<\\/script')))
