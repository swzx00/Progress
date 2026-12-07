import { defineConfig, devices } from '@playwright/test';
import { loadEnv } from 'vite';

/**
 * 部署後的冒煙測試（npm run test:smoke）：打真的正式站與 Apps Script，只讀、不登入、不寫資料。
 * 跟 playwright.config.ts 分開，因為那份一定會起本機開發伺服器。
 * 環境變數：
 * - SMOKE_BASE_URL：要測的網站，預設正式站（結尾要有 /）
 * - SMOKE_COMMIT：等網站換成這個 commit 才開始測，沒設就直接測（本機）
 * - VITE_APPS_SCRIPT_URL：沒設就用本機 .env 的
 */
process.env.VITE_APPS_SCRIPT_URL ??= loadEnv('production', process.cwd()).VITE_APPS_SCRIPT_URL;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/smoke.e2e.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: process.env.SMOKE_BASE_URL || 'https://swzx00.github.io/Progress/',
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined },
  },
  projects: [{ name: 'smoke', use: { ...devices['Desktop Chrome'] } }],
});
