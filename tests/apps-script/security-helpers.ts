import { DAY, OTHER_DAY, OWNER_TOKEN, input } from '../backend/contract';

import { loadCodeGsBackend, type CodeGsBackend } from './load-code-gs-backend';

/**
 * 資安測試（security-*.spec.ts）共用：準備一份有資料的後端、每個 action 各一組「擁有者送就會成功」的參數。
 * 密鑰、ID 用好認的假值，測試只要在回應裡找這些字串
 */
export const SECRETS = {
  SHEET_ID: 'SECRET-SHEET-ID-0123456789',
  LINE_CHANNEL_ACCESS_TOKEN: 'SECRET-LINE-TOKEN',
  LINE_USER_ID: 'SECRET-LINE-USER',
};
/** 自動填入的對方試算表（網址、姓名只有擁有者能看） */
export const TARGET_ID = 'SECRET-TARGET-ID-0123456789';
export const TARGET_URL = `https://docs.google.com/spreadsheets/d/${TARGET_ID}/edit`;
export const TARGET_NAME = '秘密姓名';
/** 已刪除紀錄的內容 */
export const DELETED_TEXT = '已經刪除的秘密';
export const EXISTING_UNIT = '既有單位';

export const ownerPost = (backend: CodeGsBackend, body: Record<string, unknown>) =>
  backend.doPost({ idToken: OWNER_TOKEN, ...body });

interface Seeded {
  backend: CodeGsBackend;
  /** DAY 那一筆紀錄的 id */
  itemId: string;
  /** 對方試算表 DAY 的格子（一開始是空的） */
  targetCell: () => { value: unknown; format: string };
}

/** DAY 有一筆紀錄、一筆已刪除，自動填入已啟用 */
export const seedBackend = (properties: Record<string, string> = {}): Seeded => {
  const backend = loadCodeGsBackend({ ...SECRETS, ...properties }, { extraFiles: ['AutoFill.gs'] });
  const target = backend.newSpreadsheet();
  const sheet = target.insertSheet('2099/1');
  sheet.getRange(1, 2).setValue(new backend.VmDate(2099, 0, 5));
  sheet.getRange(2, 1).setValue(TARGET_NAME);
  backend.books.set(TARGET_ID, target);

  const create = (overrides = {}) =>
    (ownerPost(backend, { action: 'create', item: input(overrides) }).item as { id: string }).id;
  const itemId = create({ 交辦單位: EXISTING_UNIT });
  ownerPost(backend, { action: 'delete', id: create({ 工作目標: DELETED_TEXT }) });
  ownerPost(backend, {
    action: 'saveAutoFillSetting',
    autoFill: { enabled: true, url: TARGET_URL, name: TARGET_NAME },
  });
  return { backend, itemId, targetCell: () => sheet.cell(2, 2) };
};

/** 登入且 canView 就能呼叫的讀取 */
export const READ_BODIES: Record<string, Record<string, unknown>> = {
  getDay: { date: DAY },
  getRange: { from: DAY, to: OTHER_DAY },
  search: { q: '首頁' },
  getOptions: {},
};

/** 只有擁有者能呼叫 */
export const ownerBodies = (itemId: string): Record<string, Record<string, unknown>> => ({
  create: { item: input() },
  batchCreate: { items: [input()], replace: true },
  update: { id: itemId, item: { 工作目標: '改掉' } },
  delete: { id: itemId },
  reorder: { date: DAY, ids: [itemId] },
  addOption: { category: '交辦單位', value: '新單位' },
  renameOption: { category: '交辦單位', oldValue: EXISTING_UNIT, newValue: '改名' },
  deleteOption: { category: '交辦單位', value: EXISTING_UNIT },
  saveWorkHours: {
    workHours: { start: '09:00', end: '18:00', breakStart: '12:00', breakEnd: '13:00' },
  },
  saveThemeMode: { themeMode: 'dark' },
  getAutoFillSetting: {},
  saveAutoFillSetting: { autoFill: { enabled: false, url: '', name: '' } },
  autoFillNow: { date: DAY, text: '內容' },
});

/** 某個 action 的完整請求內容（不含 idToken） */
export const bodyOf = (action: string, itemId: string): Record<string, unknown> => ({
  action,
  ...(READ_BODIES[action] ?? ownerBodies(itemId)[action]),
});

/** 所有試算表（含對方的）目前的內容，比對有沒有被動過 */
export const snapshot = (backend: CodeGsBackend): string =>
  JSON.stringify(
    [backend.spreadsheet, ...backend.books.values()].map((book) =>
      book.getSheets().map((sheet) => [sheet.name, sheet.dump()]),
    ),
  );

/** 送出原始的 POST 內容（不一定是合法的 JSON），回傳回應的文字 */
export const rawPost = (backend: CodeGsBackend, event: unknown): string =>
  (backend.global.doPost as (e: unknown) => { content: string })(event).content;
