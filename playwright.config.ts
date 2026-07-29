import { defineConfig, devices } from '@playwright/test'

const PORT = 4173
// base is '/marten/' (ADR-0006); the dev server serves under that path too.
const baseURL = `http://127.0.0.1:${PORT}/marten/`

export default defineConfig({
  testDir: './e2e',
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  // marten is mobile-first; results from a desktop viewport are not representative.
  projects: [{ name: 'mobile-chromium', use: { ...devices['Pixel 5'] } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --host 127.0.0.1`,
    url: baseURL,
    timeout: 60_000,
    reuseExistingServer: false,
  },
})
