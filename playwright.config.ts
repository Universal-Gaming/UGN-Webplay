import { defineConfig, devices } from '@playwright/test';

const webPort = Number(process.env.UGN_BROWSER_TEST_PORT || 5173);
if (!Number.isInteger(webPort) || webPort < 1024 || webPort > 65535) throw new Error('Invalid browser test port');
const baseURL = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], defaultBrowserType: 'chromium' } },
  ],
  webServer: { command: `node node_modules/vite/bin/vite.js --config vite.config.ts --host 127.0.0.1 --port ${webPort}`, url: baseURL, reuseExistingServer: !process.env.CI, env: { VITE_GATEWAY_URL: 'http://127.0.0.1:8080' } },
});
