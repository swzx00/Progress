import { describe, expect, it } from 'vitest';

import { DAY, OWNER_TOKEN, STRANGER_TOKEN, VIEWER_TOKEN } from '../backend/contract';

import { OWNER_EMAIL, VIEWER_EMAIL, fakeJwt } from './load-code-gs-backend';
import {
  DELETED_TEXT,
  READ_BODIES,
  SECRETS,
  TARGET_ID,
  TARGET_NAME,
  bodyOf,
  ownerBodies,
  ownerPost,
  rawPost,
  seedBackend,
} from './security-helpers';

/**
 * 資安：回應裡不可以有不該給的東西（密鑰、Sheet ID、白名單、自動填入設定、已刪除紀錄）。
 * it.fails 是已知、等使用者決定要不要修的問題（同 security-injection.spec.ts）
 */
const OTHER_VIEWER = 'another-viewer@example.com';
const seed = () => seedBackend({ VIEWER_EMAILS: `${VIEWER_EMAIL},${OTHER_VIEWER}` });
/** 不管是誰都不該看到 */
const ALWAYS_SECRET = [...Object.values(SECRETS), OTHER_VIEWER];

const expectNone = (text: string, secrets: string[]): void => {
  secrets.forEach((secret) => expect(text).not.toContain(secret));
};

describe('白名單的人讀到的資料', () => {
  const HIDDEN = [...ALWAYS_SECRET, OWNER_EMAIL, TARGET_ID, TARGET_NAME, DELETED_TEXT];
  const KEYS: Record<string, string[]> = {
    getDay: ['items'],
    getRange: ['items'],
    search: ['items', 'total'],
    getOptions: ['options', 'recentItems', 'themeMode', 'workHours'],
  };

  it.each(Object.keys(READ_BODIES))('%s：只有該有的欄位，沒有任何秘密', (action) => {
    const { backend, itemId } = seed();
    // 擁有者先讀過自動填入設定、同樣的資料，確認不會從快取漏出來
    ownerPost(backend, { action: 'getAutoFillSetting' });
    ownerPost(backend, bodyOf(action, itemId));
    const res = backend.doPost({ idToken: VIEWER_TOKEN, ...bodyOf(action, itemId) });
    expect(Object.keys(res).sort()).toEqual(KEYS[action]);
    expectNone(JSON.stringify(res), HIDDEN);
  });

  it('選項清單只有四個分類（自動填入設定存在同一個分頁的其他欄）', () => {
    const { backend } = seed();
    const res = backend.doPost({ idToken: VIEWER_TOKEN, action: 'getOptions' });
    expect(Object.keys(res.options as object)).toEqual([
      '交辦單位',
      '交辦人員',
      '專案名稱',
      '專案Repo',
    ]);
  });

  it.each([DELETED_TEXT, TARGET_NAME, 'docs.google.com'])('搜尋不到「%s」', (q) => {
    const { backend } = seed();
    expect(backend.doPost({ idToken: VIEWER_TOKEN, action: 'search', q })).toEqual({
      items: [],
      total: 0,
    });
  });

  it('whoami 只回自己的 email 與權限', () => {
    const { backend } = seed();
    for (const idToken of [OWNER_TOKEN, VIEWER_TOKEN, STRANGER_TOKEN]) {
      const res = backend.doPost({ idToken, action: 'whoami' });
      expect(Object.keys(res).sort()).toEqual(['canEdit', 'canView', 'email']);
    }
    const stranger = backend.doPost({ idToken: STRANGER_TOKEN, action: 'whoami' });
    expectNone(JSON.stringify(stranger), [OWNER_EMAIL, VIEWER_EMAIL, OTHER_VIEWER]);
  });
});

describe('密鑰不會出現在任何回應', () => {
  it.each(Object.keys({ ...READ_BODIES, ...ownerBodies('x') }))('擁有者呼叫 %s', (action) => {
    const { backend, itemId } = seed();
    const res = ownerPost(backend, bodyOf(action, itemId));
    expect(res.error).toBeUndefined();
    expectNone(JSON.stringify([res, backend.logs]), ALWAYS_SECRET);
  });
});

describe('錯誤訊息', () => {
  const EVERYTHING = [...ALWAYS_SECRET, OWNER_EMAIL, VIEWER_EMAIL, TARGET_ID];

  it.each(['{', 'null', '[]', '{"idToken":1}', '{"idToken":"token","action":"create"}'])(
    '壞掉的請求（%s）：不含秘密、不含程式的堆疊',
    (contents) => {
      const { backend } = seed();
      const text = rawPost(backend, { postData: { contents } });
      expect(text).toContain('"error"');
      expect(text).not.toMatch(/Code\.gs|\bat \w+_? \(/);
      expectNone(text, EVERYTHING);
    },
  );

  it('打不開對方的試算表：訊息不含試算表 ID', () => {
    const { backend } = seed();
    backend.books.clear();
    const res = ownerPost(backend, { action: 'autoFillNow', date: DAY, text: '內容' });
    expect(res.error).toContain('打不開工程部日報表');
    expectNone(JSON.stringify(res), [TARGET_ID]);
  });

  // 已知問題（低風險）：doPost／readGet_ 的 catch 原封不動回傳 String(err)，內容由 Google 決定，
  // 這裡模擬錯誤訊息帶了 Sheet ID 的情況。只有登入且有權限的人看得到
  it.fails('打不開自己的試算表：訊息不含 Sheet ID（已知問題）', () => {
    const { backend } = seed();
    backend.global.cachedSpreadsheet_ = null;
    const app = backend.global.SpreadsheetApp as { openById: (id: string) => unknown };
    app.openById = (id) => {
      throw new Error(`Document ${id} is missing`);
    };
    const res = backend.doPost({ idToken: VIEWER_TOKEN, action: 'getDay', date: DAY });
    // 沒有回錯誤是測試設定有問題：直接結束，it.fails 會報錯
    if (!res.error) return;
    expectNone(JSON.stringify(res), [SECRETS.SHEET_ID]);
  });

  // 已知問題（低風險）：tokeninfo 的網址帶著 token，連線失敗時 Apps Script 的錯誤訊息會附上網址。
  // 只會回給送出那個 token 的人自己
  it.fails('Google 驗證連線失敗：訊息不含 token（已知問題）', () => {
    const { backend } = seed();
    const fetcher = backend.global.UrlFetchApp as { fetch: (url: string) => unknown };
    fetcher.fetch = (url) => {
      throw new Error(`Address unavailable: ${url}`);
    };
    const idToken = fakeJwt();
    const res = backend.doPost({ idToken, action: 'whoami' });
    if (!res.error) return;
    expectNone(JSON.stringify(res), [idToken]);
  });
});
