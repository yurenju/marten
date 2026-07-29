import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const root = import.meta.dirname

// `base` pins three things at once: the build output, the service worker scope, and the
// OAuth redirect_uri. Change it here and all three must change together. See ADR-0006.
export default defineConfig({
  base: '/marten/',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        // Temporary: the ADR-0005 IME spike. Delete the whole spike/ tree once settled.
        'spike-ime': resolve(root, 'spike/ime/index.html'),
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
