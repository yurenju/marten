import { defineConfig, devices } from '@playwright/test'

const PORT = 4173
// base 是 '/marten/'（ADR-0006），dev server 也照這個路徑服務。
const baseURL = `http://127.0.0.1:${PORT}/marten/`

export default defineConfig({
  testDir: './e2e',
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  // marten 是 mobile-first，桌面視窗跑出來的結果沒有代表性。
  projects: [{ name: 'mobile-chromium', use: { ...devices['Pixel 5'] } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --host 127.0.0.1`,
    url: baseURL,
    timeout: 60_000,
    reuseExistingServer: false,
  },
})
