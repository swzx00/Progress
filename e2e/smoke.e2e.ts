import { expect, test, type Page } from '@playwright/test';

import { LOGIN_PROMPT } from './fixtures';

/**
 * 部署後的冒煙測試（npm run test:smoke）：對真的正式站與 Apps Script 確認「打得開、登入按鈕在、沒登入讀不到資料」。
 * 只讀、不登入、不寫資料；設定見 playwright.smoke.config.ts
 */
const COMMIT = process.env.SMOKE_COMMIT;
const API_URL = process.env.VITE_APPS_SCRIPT_URL ?? '';

/** GitHub Pages 部署完，CDN 最多要幾分鐘才換成新版 */
const DEPLOY_WAIT_MS = 5 * 60 * 1000;

// Apps Script 冷啟動要好幾秒
test.setTimeout(60_000);

test.beforeAll(async ({ playwright, baseURL }) => {
  if (!COMMIT) return;
  test.setTimeout(DEPLOY_WAIT_MS + 30_000);
  const request = await playwright.request.newContext();
  await expect
    .poll(
      async () => {
        // 加上時間避開 CDN 快取；連線失敗當成還沒換好，繼續等
        const res = await request.get(`${baseURL}?t=${Date.now()}`).catch(() => null);
        const html = (await res?.text().catch(() => '')) ?? '';
        return /<meta name="app-commit" content="([^"]*)"/.exec(html)?.[1];
      },
      { message: '正式站還沒換成這一版', timeout: DEPLOY_WAIT_MS, intervals: [5_000] },
    )
    .toBe(COMMIT);
  await request.dispose();
});

/** 記下 console 錯誤、沒接住的例外、CSP 擋下的資源、打到 Apps Script 的請求 */
const watch = async (page: Page) => {
  const errors: string[] = [];
  const apiRequests: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${message.text()}（${message.location().url}）`);
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === 'script.google.com') apiRequests.push(request.url());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`CSP 擋下 ${event.blockedURI}（${event.violatedDirective}）`);
    });
  });
  return { errors, apiRequests };
};

test('首頁打得開、有 Google 登入按鈕、沒有錯誤、沒登入不讀資料', async ({ page }) => {
  const { errors, apiRequests } = await watch(page);
  const response = await page.goto('');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle('工作進度');
  await expect(page.getByText(LOGIN_PROMPT)).toBeVisible();

  // Google 登入按鈕是 accounts.google.com 的 iframe，裡面的按鈕畫出來才算
  await expect(
    page
      .frameLocator('iframe[src^="https://accounts.google.com/gsi/button"]')
      .getByRole('button')
      .first(),
  ).toBeVisible({ timeout: 20_000 });

  // 有指定 commit（部署後）才檢查，這個功能上線前的版本沒有 CSP
  if (COMMIT) {
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  }

  // 多等一下，讓晚一點才送的請求、才出現的錯誤也抓得到
  await page.waitForTimeout(3_000);
  expect(errors).toEqual([]);
  expect(apiRequests).toEqual([]);
});

test.describe('沒有登入憑證時，Apps Script 一律拒絕', () => {
  test.beforeAll(() => {
    expect(API_URL, '沒有設定 VITE_APPS_SCRIPT_URL').toMatch(/^https:\/\/script\.google\.com\//);
  });

  test('POST 讀取（從正式站頁面送，連 CORS、CSP 一起測）', async ({ page }) => {
    await page.goto('');
    const body = await page.evaluate(async (url) => {
      // 跟 useWorkItems.ts 的 postApi 一樣用 text/plain
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'getOptions' }),
      });
      return (await res.json()) as unknown;
    }, API_URL);
    expect(body).toEqual({ error: expect.any(String), code: 'UNAUTHORIZED' });
  });

  test('GET（doGet 已停用）', async ({ request }) => {
    const res = await request.get(API_URL);
    expect(await res.json()).toEqual({ error: expect.any(String), code: 'UNAUTHORIZED' });
  });
});
