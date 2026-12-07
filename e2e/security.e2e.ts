import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import type { Page } from '@playwright/test';

import { dataRows } from './helpers';
import { expect, LOGIN_PROMPT, openHome, test } from './fixtures';

/**
 * 資安：在真的瀏覽器裡確認惡意內容不會執行、正式版不會啟動 MSW 假後端、不能被嵌進別的網頁。只在桌面跑（playwright.config.ts）。
 * 沒登入不送讀取請求在 theme.e2e.ts、token 不存瀏覽器在 flows.e2e.ts，這裡不重複
 */
const PAYLOADS = [
  '<img src=x onerror="window.__xss=1;alert(1)">',
  '<svg onload="window.__xss=1;alert(1)"></svg>',
  '"><iframe src="javascript:parent.__xss=1"></iframe>',
  '<a href="javascript:window.__xss=1" onmouseover="window.__xss=1">x</a>',
];

test.describe('XSS：輸入的 HTML 只會顯示成文字', () => {
  test.use({ loggedIn: true });

  test('新增後在表格、tooltip、下拉選單、搜尋、刪除確認、本日總結都不會執行', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    const expectSafe = async () => {
      expect(dialogs).toEqual([]);
      expect(await page.evaluate(() => '__xss' in window)).toBe(false);
      await expect(
        page.locator('img[src="x"], iframe[src^="javascript"], a[href^="javascript"]'),
      ).toHaveCount(0);
      expect(
        await page.evaluate(() =>
          [...document.querySelectorAll('*')].some((el) =>
            [...el.attributes].some(({ name }) => /^on/i.test(name)),
          ),
        ),
      ).toBe(false);
    };

    // 重複幾次讓內容被截斷，滑過去才會出現 tooltip
    const text = Array(8).fill(PAYLOADS.join('\n')).join('\n').slice(0, 490);
    const unit = '<img src=x onerror="window.__xss=1">';
    await openHome(page);
    await page.getByRole('button', { name: '工具' }).click();
    await page.locator('.n-dropdown-option', { hasText: /選項/ }).click();
    await page.locator('.options-manager__category-btn', { hasText: '交辦單位' }).click();
    const manager = page.getByRole('dialog');
    await manager.getByRole('textbox').first().fill(unit);
    await manager.getByRole('button', { name: '新增' }).click();
    await expect(page.locator('.options-manager__item-value', { hasText: unit })).toBeVisible();
    await expectSafe();
    await manager.getByRole('button', { name: '關閉' }).first().click();
    await expect(manager).toBeHidden();

    await dataRows(page).first().getByRole('button', { name: '編輯' }).first().click();
    const form = page.locator('.work-item-form__panel');
    const field = (label: string) => form.locator('label', { hasText: label });
    await field('交辦單位').locator('.n-base-selection').click();
    await page.locator('.n-base-select-option', { hasText: unit }).click();
    await expectSafe();
    await field('工作目標').locator('textarea').fill(text);
    await field('處理內容').locator('textarea').fill(text);
    await form.getByRole('button', { name: '儲存' }).click();
    await expect(form).toBeHidden();

    const row = dataRows(page).first();
    await expect(row).toContainText(PAYLOADS[0]!);
    await expectSafe();

    await row.locator('.work-item-table__cell--target').hover();
    await expect(page.locator('.n-tooltip')).toContainText(PAYLOADS[0]!);
    await expectSafe();

    await row.getByRole('button', { name: '刪除' }).first().click();
    await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toContainText(
      PAYLOADS[0]!,
    );
    await expectSafe();
    await page.getByRole('button', { name: '取消' }).click();

    await page.getByRole('button', { name: '工具' }).click();
    await page.locator('.n-dropdown-option', { hasText: '本日總結' }).click();
    await expect(page.getByRole('textbox', { name: '本日總結內容' })).toHaveValue(/<img src=x/);
    await expectSafe();
    await page.keyboard.press('Escape');

    const box = page.getByRole('combobox', { name: '搜尋全部紀錄' });
    await box.fill('onerror');
    await box.press('Enter');
    await expect(page.locator('mark').first()).toHaveText('onerror');
    await expectSafe();
  });

  test('網址的 ?q= 帶 HTML：不會執行', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await page.goto(`/?q=${encodeURIComponent(PAYLOADS[0]!)}`);
    await expect(page.getByRole('combobox', { name: '搜尋全部紀錄' })).toHaveValue(PAYLOADS[0]!);
    await expect(page.getByRole('status').filter({ hasText: '搜尋結果' })).toContainText(
      PAYLOADS[0]!,
    );
    expect(dialogs).toEqual([]);
    expect(await page.evaluate(() => '__xss' in window)).toBe(false);
  });
});

test.describe('正式版', () => {
  // 同一個 worker 依序跑：平行的話每個 worker 各 build 一次，Vite 不允許同時 build
  test.describe.configure({ mode: 'default' });

  const ORIGIN = 'https://progress.test';
  const TYPES: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
  };
  let outDir = '';

  test.beforeAll(() => {
    test.setTimeout(120_000);
    outDir = mkdtempSync(join(tmpdir(), 'progress-e2e-'));
    execFileSync(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'build', '--outDir', outDir, '--emptyOutDir'],
      {
        stdio: 'pipe',
        env: {
          ...process.env,
          // Playwright 會設成 test，build 出來就不是正式版
          NODE_ENV: 'production',
          VITE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/e2e/exec',
          VITE_GOOGLE_CLIENT_ID: 'e2e-client-id',
          // 開發用的開關打開，正式版也不能啟動 MSW
          VITE_ENABLE_MSW: 'true',
        },
      },
    );
  });

  test.afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  /** 用攔截請求的方式，在 ORIGIN 提供建置出來的檔案 */
  const serveBuild = (page: Page) =>
    page.context().route(`${ORIGIN}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      const file = join(outDir, path === '/' ? 'index.html' : path);
      return existsSync(file)
        ? route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] })
        : route.fulfill({ status: 404 });
    });

  test('不會註冊 MSW 的 Service Worker，也沒有資源被 CSP 擋下', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.addInitScript(() => {
      const list: string[] = [];
      (window as unknown as { __csp: string[] }).__csp = list;
      document.addEventListener('securitypolicyviolation', (event) => {
        list.push(`${event.violatedDirective} ${event.blockedURI}`);
      });
    });
    await serveBuild(page);
    await page.goto(`${ORIGIN}/`);
    await expect(page.getByText(LOGIN_PROMPT)).toBeVisible();
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
    const registrations = await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    );
    expect(registrations).toBe(0);
    expect(requests.filter((url) => /mockServiceWorker|script\.google\.com/.test(url))).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  });

  test('被別的網頁嵌入：不顯示畫面，只有開新分頁的連結', async ({ page }) => {
    await serveBuild(page);
    await page.context().route('https://outer.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<iframe src="${ORIGIN}/" width="800" height="600"></iframe>`,
      }),
    );
    await page.goto('https://outer.test/');
    const frame = page.frameLocator('iframe');
    await expect(frame.getByRole('link', { name: '在新分頁開啟' })).toHaveAttribute(
      'href',
      `${ORIGIN}/`,
    );
    await expect(frame.getByText(LOGIN_PROMPT)).toHaveCount(0);
    await expect(frame.getByRole('button')).toHaveCount(0);
  });
});
