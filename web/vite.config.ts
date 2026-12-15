import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // 直接引用仓库根的派生数据，避免复制出第二份
      '@data': path.resolve(import.meta.dirname, '../data/wuthering-waves'),
    },
  },
  server: {
    port: 5173,
    // 数据在 web/ 之外，需要放开上级目录访问
    fs: {
      allow: [path.resolve(import.meta.dirname, '..')],
    },
    // 开发时把 /api 转发到后端，避免 CORS
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
})
