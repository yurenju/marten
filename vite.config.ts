import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const root = import.meta.dirname

// base 綁住三個地方：打包輸出、service worker 的 scope、OAuth 的 redirect_uri。
// 改這裡就要三個一起改。見 ADR-0006。
export default defineConfig({
  base: '/marten/',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        // 暫時的：ADR-0005 的 IME spike。驗證完就整個 spike/ 刪掉。
        'spike-ime': resolve(root, 'spike/ime/index.html'),
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
