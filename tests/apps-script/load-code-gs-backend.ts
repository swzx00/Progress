import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

import { OWNER_TOKEN, STRANGER_TOKEN, VIEWER_TOKEN, readBody } from '../backend/contract';

import { FakeSpreadsheet } from './fake-spreadsheet';

/**
 * 在 Node 裡把 apps-script/Code.gs 當成真的後端跑：SpreadsheetApp 換成假的試算表（fake-spreadsheet.ts），
 * 其他 Apps Script 服務（指令碼屬性、UUID、日期格式化、登入驗證、回應輸出）也換成假的。
 * doGet／doPost 回傳解析好的 JSON，跟前端收到的一樣
 */
const readScript = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../apps-script/${name}`, import.meta.url)), 'utf-8');
const SOURCE = readScript('Code.gs');

export const OWNER_EMAIL = 'owner@example.com';
export const VIEWER_EMAIL = 'viewer@example.com';
export const STRANGER_EMAIL = 'stranger@example.com';
export const CLIENT_ID = 'test-client-id';

const TOKEN_EMAILS: Record<string, string> = {
  [OWNER_TOKEN]: OWNER_EMAIL,
  [VIEWER_TOKEN]: VIEWER_EMAIL,
  [STRANGER_TOKEN]: STRANGER_EMAIL,
};

const encodePart = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * 假的 Google ID Token（JWT 格式）：claims 是 token 自己寫的內容（Code.gs 打 tokeninfo 前先看），
 * info 是 tokeninfo 驗證後回的內容（放在簽章那一段，假的 tokeninfo 從那裡拿）
 */
export const fakeJwt = (claims: Record<string, unknown> = {}, info: unknown = null): string =>
  [
    { alg: 'RS256' },
    { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: 4102444800, ...claims },
    info,
  ]
    .map(encodePart)
    .join('.');

/** 測試裡的簡寫（上面三個假 token、JSON 字串）換成 JWT，其他的照原樣送 */
const toJwt = (idToken: unknown): unknown => {
  if (typeof idToken !== 'string') return idToken;
  const info = tokenPayload(idToken);
  return info ? fakeJwt({}, info) : idToken;
};

/** 簡寫代表的 tokeninfo 回應：三個假 token 對應各自的帳號，idToken 是 JSON 字串時直接當成 payload */
const tokenPayload = (idToken: string): Record<string, unknown> | null => {
  const email = TOKEN_EMAILS[idToken];
  if (email) return { email, email_verified: 'true', aud: CLIENT_ID };
  try {
    const value: unknown = JSON.parse(idToken);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * Utilities.formatDate：測試時區固定台灣，所以直接用本地時間的年月日時分秒。
 * 試算表時區是 Asia/Taipei、指令碼時區刻意設成別的（Session.getScriptTimeZone），
 * 傳進來的不是試算表時區就丟錯：日期要用試算表時區格式化，不然兩邊設定不同時會差一天
 */
const SHEET_TIME_ZONE = 'Asia/Taipei';
const formatDate = (date: Date, tz: string, format: string): string => {
  if (tz !== SHEET_TIME_ZONE) throw new Error(`formatDate 用了試算表以外的時區：${tz}`);
  return format
    .replace('yyyy', String(date.getFullYear()))
    .replace('MM', pad(date.getMonth() + 1))
    .replace('dd', pad(date.getDate()))
    .replace('HH', pad(date.getHours()))
    .replace('mm', pad(date.getMinutes()))
    .replace('ss', pad(date.getSeconds()));
};

export interface CodeGsBackend {
  spreadsheet: FakeSpreadsheet;
  /** 已停用的 doGet（一律回登入錯誤） */
  doGet: (params: Record<string, string>) => Record<string, unknown>;
  doPost: (body: Record<string, unknown>) => Record<string, unknown>;
  /** 用擁有者的 token 打讀取 action（參數同 readBody），idToken 可以換成別人的 */
  read: (params: Record<string, string>, idToken?: string) => Record<string, unknown>;
  /** tokeninfo 被呼叫過的次數（驗證過的 token 有快取，不會每次都打） */
  tokenInfoCalls: () => number;
  /** 指令碼屬性（可以直接改，模擬在 Apps Script 編輯器改 VIEWER_EMAILS 等） */
  properties: Record<string, string>;
  /** Code.gs 的全域（常數、函式，例如一次性整理函式 compactOptionsSheet） */
  global: Record<string, unknown>;
  /** 其他試算表（SpreadsheetApp.openById 用 ID 找），例如 LegacyImport.gs 讀的舊表 */
  books: Map<string, FakeSpreadsheet>;
  /** 建一份空的試算表（日期用 Code.gs 那個環境的 Date） */
  newSpreadsheet: () => FakeSpreadsheet;
  /** Code.gs 那個環境的 Date，測試要放日期儲存格時用 */
  VmDate: DateConstructor;
  /** Logger.log 寫過的內容 */
  logs: string[];
  /** LockService 的拿鎖（'lock'）、放鎖（'release'）紀錄 */
  lockCalls: string[];
  /** 打到 LINE push API 的請求（含失敗的） */
  linePushes: { token: string; to: string; text: string }[];
  /** CacheService.getScriptCache() 的內容（鍵 → 值與存活秒數），不模擬過期，要測過期就直接刪 */
  cache: Map<string, { value: string; seconds: number }>;
  /** MailApp.sendEmail 寄過的信 */
  mails: { to: string; subject: string; body: string }[];
  /** ScriptApp.newTrigger 建立的觸發器設定、deleteTrigger 刪掉的觸發器 */
  triggers: { created: Record<string, unknown>[]; deleted: string[] };
}

export interface LoadOptions {
  /** 跟 Code.gs 一起載入的其他指令碼檔案（同一個 Apps Script 專案共用全域），例如 'LegacyImport.gs' */
  extraFiles?: string[];
  /** false：LockService 拿不到鎖（模擬其他寫入一直沒結束） */
  lockAvailable?: boolean;
  /**
   * 台灣辦公日曆（UrlFetchApp 抓 cdn.jsdelivr.net 的 {年}.json）：年份 → 那一年的資料，
   * 數字代表回應的 HTTP 狀態碼（例如 503），沒列到的年份回 404
   */
  holidays?: Record<string, { date: string; isHoliday: boolean }[] | number>;
  /** 已經存在的觸發器（ScriptApp.getProjectTriggers）的函式名稱 */
  existingTriggers?: string[];
  /** LINE push API 的回應：HTTP 狀態碼（預設 200），'throw' 模擬連線失敗 */
  lineResponse?: number | 'throw';
  /** false：CacheService 一呼叫就丟錯（模擬快取服務異常） */
  cacheAvailable?: boolean;
}

export const loadCodeGsBackend = (
  properties: Record<string, string> = {},
  {
    extraFiles = [],
    lockAvailable = true,
    holidays = {},
    existingTriggers = [],
    lineResponse = 200,
    cacheAvailable = true,
  }: LoadOptions = {},
): CodeGsBackend => {
  const props: Record<string, string> = {
    SHEET_ID: 'sheet-id',
    GOOGLE_CLIENT_ID: CLIENT_ID,
    OWNER_EMAIL,
    VIEWER_EMAILS: VIEWER_EMAIL,
    ...properties,
  };
  let uuid = 0;
  let tokenInfoCount = 0;
  const context = createContext({});
  // 試算表裡的日期要用 Code.gs 那個環境的 Date 建立，Code.gs 的 instanceof Date 才認得
  const VmDate = runInContext('Date', context) as DateConstructor;
  const spreadsheet = new FakeSpreadsheet(VmDate);
  const books = new Map<string, FakeSpreadsheet>();
  const logs: string[] = [];
  const lockCalls: string[] = [];
  const mails: CodeGsBackend['mails'] = [];
  const linePushes: CodeGsBackend['linePushes'] = [];
  const cache: CodeGsBackend['cache'] = new Map();
  const triggers: CodeGsBackend['triggers'] = { created: [], deleted: [] };
  const projectTriggers = existingTriggers.map((handler) => ({
    getHandlerFunction: () => handler,
  }));

  Object.assign(context, {
    SpreadsheetApp: {
      openById: (id: string) => {
        if (id && id === props.SHEET_ID) return spreadsheet;
        const book = books.get(id);
        if (!book) throw new Error(`找不到試算表 ${id}`);
        return book;
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (key: string) => props[key] ?? null }),
    },
    Utilities: {
      getUuid: () => `uuid-${++uuid}`,
      formatDate,
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      // Apps Script 回傳的是有號 byte（-128～127）陣列
      computeDigest: (_algorithm: string, value: string) =>
        [...createHash('sha256').update(value, 'utf8').digest()].map((b) =>
          b > 127 ? b - 256 : b,
        ),
      // 跟 Apps Script 一樣嚴格：沒補 = 到 4 的倍數、有其他字元就丟錯
      base64DecodeWebSafe: (text: string) => {
        if (text.length % 4 !== 0 || !/^[\w-]*={0,2}$/.test(text)) {
          throw new Error('Could not decode string.');
        }
        return [...Buffer.from(text, 'base64url')].map((b) => (b > 127 ? b - 256 : b));
      },
      newBlob: (bytes: number[]) => ({
        getDataAsString: () => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString(),
      }),
      base64EncodeWebSafe: (bytes: number[]) =>
        Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString('base64url'),
    },
    Session: { getScriptTimeZone: () => 'America/New_York' },
    // lockCalls 記錄拿鎖、放鎖，確認 doPost 有加鎖
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          lockCalls.push('lock');
          return lockAvailable;
        },
        releaseLock: () => void lockCalls.push('release'),
      }),
    },
    UrlFetchApp: {
      fetch: (url: string, params?: { headers?: Record<string, string>; payload?: string }) => {
        if (url === 'https://api.line.me/v2/bot/message/push') {
          const body = JSON.parse(params?.payload ?? '{}') as {
            to: string;
            messages: { type: string; text: string }[];
          };
          linePushes.push({
            token: (params?.headers?.Authorization ?? '').replace(/^Bearer /, ''),
            to: body.to,
            text: body.messages[0]!.text,
          });
          if (lineResponse === 'throw') throw new Error('Address unavailable');
          return {
            getResponseCode: () => lineResponse,
            getContentText: () =>
              lineResponse === 200 ? '{}' : '{"message":"Authentication failed"}',
          };
        }
        const holiday = /\/TaiwanCalendar\/data\/(\d{4})\.json$/.exec(url);
        if (holiday) {
          const data = holidays[holiday[1]!] ?? 404;
          return {
            getResponseCode: () => (typeof data === 'number' ? data : 200),
            getContentText: () => (typeof data === 'number' ? '' : JSON.stringify(data)),
          };
        }
        tokenInfoCount++;
        const idToken = decodeURIComponent(new URL(url).searchParams.get('id_token') ?? '');
        const payload = JSON.parse(
          Buffer.from(idToken.split('.')[2] ?? '', 'base64url').toString() || 'null',
        ) as Record<string, unknown> | null;
        return {
          getResponseCode: () => (payload ? 200 : 400),
          getContentText: () => JSON.stringify(payload ?? { error: 'invalid_token' }),
        };
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({
        content: text,
        getContent() {
          return this.content;
        },
        setMimeType() {
          return this;
        },
      }),
    },
    CacheService: {
      getScriptCache: () => {
        if (!cacheAvailable) throw new Error('Service unavailable: Cache');
        return {
          get: (key: string) => cache.get(key)?.value ?? null,
          put: (key: string, value: string, seconds: number) => {
            if (value.length > 100000) throw new Error('Argument too large: value');
            cache.set(key, { value, seconds });
          },
        };
      },
    },
    MailApp: {
      sendEmail: (to: string, subject: string, body: string) =>
        void mails.push({ to, subject, body }),
    },
    ScriptApp: {
      getProjectTriggers: () => [...projectTriggers],
      deleteTrigger: (trigger: { getHandlerFunction: () => string }) => {
        triggers.deleted.push(trigger.getHandlerFunction());
        projectTriggers.splice(projectTriggers.indexOf(trigger), 1);
      },
      // 鏈式建立觸發器：每個設定方法把參數記下來，create() 時存進 triggers.created
      newTrigger: (handler: string) => {
        const config: Record<string, unknown> = { handler };
        const builder: Record<string, (...args: unknown[]) => unknown> = {};
        ['timeBased', 'everyDays', 'atHour', 'inTimezone', 'nearMinute'].forEach((method) => {
          builder[method] = (...args: unknown[]) => {
            config[method] = args.length > 0 ? args[0] : true;
            return builder;
          };
        });
        builder.create = () => void triggers.created.push(config);
        return builder;
      },
    },
    Logger: { log: (message: unknown) => void logs.push(String(message)) },
  });
  runInContext(SOURCE, context, { filename: 'Code.gs' });
  extraFiles.forEach((name) => runInContext(readScript(name), context, { filename: name }));

  const global = context as unknown as Record<string, unknown>;
  const parse = (output: { content: string }): Record<string, unknown> =>
    JSON.parse(output.content) as Record<string, unknown>;
  const doPost = (body: Record<string, unknown>): Record<string, unknown> =>
    parse(
      (global.doPost as (e: unknown) => { content: string })({
        postData: { contents: JSON.stringify({ ...body, idToken: toJwt(body.idToken) }) },
      }),
    );

  return {
    spreadsheet,
    global,
    books,
    newSpreadsheet: () => new FakeSpreadsheet(VmDate),
    VmDate,
    logs,
    lockCalls,
    mails,
    linePushes,
    cache,
    triggers,
    doGet: (params) =>
      parse((global.doGet as (e: unknown) => { content: string })({ parameter: params })),
    doPost,
    read: (params, idToken = OWNER_TOKEN) => doPost({ idToken, ...readBody(params) }),
    tokenInfoCalls: () => tokenInfoCount,
    properties: props,
  };
};
