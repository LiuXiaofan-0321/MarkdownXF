declare module 'markdown-it-footnote' {
  import type { PluginSimple } from 'markdown-it'
  const plugin: PluginSimple
  export default plugin
}

declare module 'markdown-it-*' {
  import type { PluginSimple } from 'markdown-it'
  const plugin: PluginSimple
  export default plugin
  export const full: PluginSimple
}
