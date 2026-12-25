import { defineConfig } from 'vite'

export default defineConfig({
  clearScreen: false,
  server: { port: 5183, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2023', chunkSizeWarningLimit: 6000 },
})
