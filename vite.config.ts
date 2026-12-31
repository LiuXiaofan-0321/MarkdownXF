import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  // 只面向 WebView2 等现代内核，不做旧浏览器降级
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, reportCompressedSize: false },
})
