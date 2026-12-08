import { defineConfig } from '@playwright/test';

// Another checkout can run this suite at the same time on its own port: KITE_WEB_PORT=5190 npm run test:e2e
const PORT = Number(process.env.KITE_WEB_PORT) || 5174;
const BASE = `http://localhost:${PORT}/`;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: true,
  // Hosted CI runners are three to four times slower than a laptop: fewer tests at once, and a
  // test that only fails under that load is tried again (it then counts as flaky, not failed).
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  use: {
    baseURL: BASE,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: BASE,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
