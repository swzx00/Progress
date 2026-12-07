import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DAY, OWNER_TOKEN, STRANGER_TOKEN, VIEWER_TOKEN, input } from '../backend/contract';

import { CLIENT_ID, OWNER_EMAIL, VIEWER_EMAIL, fakeJwt } from './load-code-gs-backend';
import {
  READ_BODIES,
  bodyOf,
  ownerBodies,
  ownerPost,
  rawPost,
  seedBackend,
  snapshot,
} from './security-helpers';

/**
 * 資安：每個 action × 每種身分。action 清單直接從 Code.gs 找，新增 action 沒有補進 security-helpers.ts 就會失敗，
 * 逼著決定誰可以用。基本的登入、權限案例在 backend/contract.ts 與 sheet.spec.ts，這裡不重複
 */
const CODE_GS = readFileSync('apps-script/Code.gs', 'utf-8');
const OWNER_ACTIONS = Object.keys(ownerBodies('x'));
const READ_ACTIONS = Object.keys(READ_BODIES);
const ALL_ACTIONS = [...READ_ACTIONS, ...OWNER_ACTIONS];

const UNAUTHORIZED = { error: '未登入或登入已失效', code: 'UNAUTHORIZED' };
const FORBIDDEN = { error: '這個帳號沒有權限', code: 'FORBIDDEN' };

/** tokeninfo 驗證通過、內容是 overrides 的假 token */
const tokenOf = (overrides: Record<string, unknown>): string =>
  JSON.stringify({ email: OWNER_EMAIL, email_verified: 'true', aud: CLIENT_ID, ...overrides });

it('測試涵蓋 Code.gs 的每個 action', () => {
  const handled = [...CODE_GS.matchAll(/body\.action === '(\w+)'/g)].map((match) => match[1]!);
  const reads = /READ_ACTION_TYPES = \{([^}]*)\}/.exec(CODE_GS)![1]!.match(/\w+(?=:)/g)!;
  expect(new Set([...handled, ...reads])).toEqual(new Set(['whoami', ...ALL_ACTIONS]));
});

describe('權限：每個 action', () => {
  it.each(ALL_ACTIONS)('%s：擁有者可以用（確認測試的參數是對的）', (action) => {
    const { backend, itemId } = seedBackend();
    expect(ownerPost(backend, bodyOf(action, itemId)).error).toBeUndefined();
  });

  it.each(OWNER_ACTIONS)('%s：白名單的人 FORBIDDEN，什麼都不動', (action) => {
    const { backend, itemId } = seedBackend();
    const before = snapshot(backend);
    const res = backend.doPost({ idToken: VIEWER_TOKEN, ...bodyOf(action, itemId) });
    expect(res).toEqual(FORBIDDEN);
    expect(snapshot(backend)).toBe(before);
  });

  it.each(ALL_ACTIONS)('%s：不在白名單的人 FORBIDDEN，什麼都不動', (action) => {
    const { backend, itemId } = seedBackend();
    const before = snapshot(backend);
    const res = backend.doPost({ idToken: STRANGER_TOKEN, ...bodyOf(action, itemId) });
    expect(res).toEqual(FORBIDDEN);
    expect(snapshot(backend)).toBe(before);
  });

  it('從白名單移除後，下一個請求就被擋（token 已經驗證過、資料在快取裡也一樣）', () => {
    const { backend, itemId } = seedBackend();
    const idToken = tokenOf({ email: VIEWER_EMAIL, exp: '9999999999' });
    const read = (action: string) => backend.doPost({ idToken, ...bodyOf(action, itemId) });
    READ_ACTIONS.forEach((action) => expect(read(action).error).toBeUndefined());
    backend.properties.VIEWER_EMAILS = '';
    READ_ACTIONS.forEach((action) => expect(read(action)).toEqual(FORBIDDEN));
  });

  it.each([
    'xowner@example.com',
    'owner@example.com.evil.example',
    'owner+x@example.com',
    'owner@example.com,viewer@example.com',
    '*',
    'example.com',
  ])('長得像的 email（%s）不會被當成擁有者或白名單', (email) => {
    const { backend } = seedBackend();
    expect(backend.doPost({ idToken: tokenOf({ email }), action: 'whoami' })).toMatchObject({
      canView: false,
      canEdit: false,
    });
  });
});

const BAD_TOKENS: [string, unknown][] = [
  ['沒帶', undefined],
  ['null', null],
  ['空字串', ''],
  ['空白', '   '],
  ['數字', 123],
  ['true', true],
  ['陣列包著有效的 token', [OWNER_TOKEN]],
  ['物件', { email: OWNER_EMAIL, email_verified: true, aud: CLIENT_ID }],
  ['亂碼（過期、偽造的 token 一樣是 tokeninfo 回 400）', 'not.a.token'],
  [
    '自己做的 JWT（alg: none）',
    `${btoa('{"alg":"none"}')}.${btoa(`{"email":"${OWNER_EMAIL}","aud":"${CLIENT_ID}"}`)}.`,
  ],
  ['別的網站的 token（aud 不符）', tokenOf({ aud: 'other-client' })],
  ['沒有 aud', tokenOf({ aud: undefined })],
  ['aud 是陣列', tokenOf({ aud: [CLIENT_ID] })],
  ['email_verified 是 false', tokenOf({ email_verified: false })],
  ['email_verified 是 "false"', tokenOf({ email_verified: 'false' })],
  ['沒有 email_verified', tokenOf({ email_verified: undefined })],
  ['email_verified 是 1', tokenOf({ email_verified: 1 })],
  ['沒有 email', tokenOf({ email: undefined })],
  ['email 是空白', tokenOf({ email: ' ' })],
];

describe('登入憑證：每種壞 token × 每個 action', () => {
  it.each(BAD_TOKENS)('%s：全部 UNAUTHORIZED，什麼都不動、不拿鎖', (_, idToken) => {
    const { backend, itemId } = seedBackend();
    const before = snapshot(backend);
    const locks = backend.lockCalls.length;
    for (const action of ['whoami', ...ALL_ACTIONS]) {
      expect(backend.doPost({ ...bodyOf(action, itemId), idToken })).toEqual(UNAUTHORIZED);
    }
    expect(snapshot(backend)).toBe(before);
    expect(backend.lockCalls).toHaveLength(locks);
  });

  it('請求裡自己帶 email、角色不算數', () => {
    const { backend, itemId } = seedBackend();
    const forged = { email: OWNER_EMAIL, canEdit: true, canView: true, role: { canEdit: true } };
    const body = { ...bodyOf('delete', itemId), ...forged };
    expect(backend.doPost(body)).toEqual(UNAUTHORIZED);
    expect(backend.doPost({ ...body, idToken: VIEWER_TOKEN })).toEqual(FORBIDDEN);
  });
});

describe('明顯假的 token 不用去問 Google（省 UrlFetchApp 的每日額度）', () => {
  const INFO = { email: OWNER_EMAIL, email_verified: 'true', aud: CLIENT_ID };
  const past = Math.floor(Date.now() / 1000) - 1;
  const [head, body, sign] = fakeJwt({}, INFO).split('.') as [string, string, string];

  it.each([
    ['亂碼', 'abc'],
    ['只有兩段', `${head}.${body}`],
    ['四段', `${head}.${body}.${sign}.x`],
    ['有一段是空的', `${head}.${body}.`],
    ['有不該有的字元', `${head}.${body}.${sign}&x=1`],
    ['中間那段解不開', `${head}.a.${sign}`],
    ['中間那段不是 JSON', `${head}.${btoa('hello').replaceAll('=', '')}.${sign}`],
    ['中間那段是 null', `${head}.${btoa('null').replaceAll('=', '')}.${sign}`],
    ['太長', `${head}.${body}.${'x'.repeat(5000)}`],
    ['過期', fakeJwt({ exp: past }, INFO)],
    ['沒有 exp', fakeJwt({ exp: undefined }, INFO)],
    ['exp 不是數字', fakeJwt({ exp: 'never' }, INFO)],
    ['別的網站的（aud 不符）', fakeJwt({ aud: 'other-client' }, INFO)],
    ['aud 是陣列', fakeJwt({ aud: [CLIENT_ID] }, INFO)],
    ['不是 Google 發的', fakeJwt({ iss: 'https://evil.example' }, INFO)],
    ['沒有 iss', fakeJwt({ iss: undefined }, INFO)],
  ])('%s', (_, idToken) => {
    const { backend } = seedBackend();
    const calls = backend.tokenInfoCalls();
    expect(backend.doPost({ idToken, action: 'whoami' })).toEqual(UNAUTHORIZED);
    expect(backend.tokenInfoCalls()).toBe(calls);
  });

  it.each([
    ['一般', {}],
    ['iss 沒有 https://', { iss: 'accounts.google.com' }],
    ['exp 是字串', { exp: '4102444800' }],
    // 各種長度的 payload（base64 要補 0～2 個 =）、中文名字都要解得開
    ['名字是中文', { name: '王小明' }],
    ['多 1 個字', { name: 'a' }],
    ['多 2 個字', { name: 'ab' }],
    ['多 3 個字', { name: 'abc' }],
  ])('看起來正常的 token 照樣問 Google：%s', (_, claims) => {
    const { backend } = seedBackend();
    const res = backend.doPost({ idToken: fakeJwt(claims, INFO), action: 'whoami' });
    expect(res).toMatchObject({ email: OWNER_EMAIL, canEdit: true });
  });

  it('內容偽造得很像、但 Google 不承認：UNAUTHORIZED', () => {
    const { backend, itemId } = seedBackend();
    const idToken = fakeJwt({ email: OWNER_EMAIL, email_verified: true });
    const calls = backend.tokenInfoCalls();
    expect(backend.doPost({ ...bodyOf('delete', itemId), idToken })).toEqual(UNAUTHORIZED);
    expect(backend.tokenInfoCalls()).toBe(calls + 1);
  });
});

describe('設定不完整時寧可拒絕', () => {
  it.each([[''], [undefined], [null], [CLIENT_ID]])(
    '沒設定 GOOGLE_CLIENT_ID：token 的 aud 是 %j 也不會通過',
    (aud) => {
      const { backend, itemId } = seedBackend();
      backend.properties.GOOGLE_CLIENT_ID = '';
      for (const action of ALL_ACTIONS) {
        const res = backend.doPost({ ...bodyOf(action, itemId), idToken: tokenOf({ aud }) });
        expect(res).toEqual(UNAUTHORIZED);
      }
    },
  );

  it('沒設定 OWNER_EMAIL：沒有人能寫入，擁有者也不能讀', () => {
    const { backend, itemId } = seedBackend();
    backend.properties.OWNER_EMAIL = '';
    for (const action of OWNER_ACTIONS) {
      for (const idToken of [OWNER_TOKEN, VIEWER_TOKEN]) {
        expect(backend.doPost({ idToken, ...bodyOf(action, itemId) })).toEqual(FORBIDDEN);
      }
    }
    for (const action of READ_ACTIONS) {
      expect(ownerPost(backend, bodyOf(action, itemId))).toEqual(FORBIDDEN);
    }
  });
});

describe('不合法的請求', () => {
  it.each([
    ['空的', ''],
    ['不是 JSON', '{'],
    ['表單格式', 'action=delete&id=1'],
    ['null', 'null'],
    ['數字', '1'],
    ['陣列', '[]'],
  ])('%s：回錯誤，不寫入', (_, contents) => {
    const { backend } = seedBackend();
    const before = snapshot(backend);
    expect(JSON.parse(rawPost(backend, { postData: { contents } }))).toHaveProperty('error');
    expect(snapshot(backend)).toBe(before);
  });

  it('沒有 postData、沒有事件：回錯誤', () => {
    const { backend } = seedBackend();
    for (const event of [undefined, {}]) {
      expect(JSON.parse(rawPost(backend, event))).toHaveProperty('error');
    }
  });

  it.each([
    [undefined],
    [''],
    ['Create'],
    ['constructor'],
    ['__proto__'],
    ['handleDelete_'],
    [['create']],
    [{ action: 'create' }],
  ])('未知的 action（%j）：擁有者回錯誤、檢視者 FORBIDDEN，都不寫入', (action) => {
    const { backend, itemId } = seedBackend();
    const before = snapshot(backend);
    const body = { ...ownerBodies(itemId).create, action };
    expect(ownerPost(backend, body).error).toBe('未知的 action');
    expect(backend.doPost({ ...body, idToken: VIEWER_TOKEN })).toEqual(FORBIDDEN);
    expect(snapshot(backend)).toBe(before);
  });

  // 這兩個本來就不需要參數（saveWorkHours 沒帶等於清除設定）
  const NEED_PARAMS = OWNER_ACTIONS.filter(
    (action) => !['saveWorkHours', 'getAutoFillSetting'].includes(action),
  );
  it.each(NEED_PARAMS)('%s 沒帶參數：回錯誤，不寫入，鎖有放掉', (action) => {
    const { backend } = seedBackend();
    const before = snapshot(backend);
    expect(ownerPost(backend, { action }).error).toEqual(expect.any(String));
    expect(snapshot(backend)).toBe(before);
    expect(backend.lockCalls.at(-1)).toBe('release');
  });

  it('update 不能偷改 id、項次，也碰不到別筆', () => {
    const { backend, itemId } = seedBackend();
    const other = ownerPost(backend, { action: 'create', item: input({ 工作目標: '別筆' }) })
      .item as { id: string };
    ownerPost(backend, { action: 'update', id: itemId, item: { id: other.id, 項次: 99 } });
    const { items } = backend.read({ date: DAY }) as {
      items: { id: string; 項次: number; 工作目標: string }[];
    };
    expect(items.map(({ id, 項次 }) => [id, 項次])).toEqual([
      [itemId, 1],
      [other.id, 2],
    ]);
    expect(items[1]!.工作目標).toBe('別筆');
  });

  it('doGet 帶什麼參數都拿不到資料', () => {
    const { backend, itemId } = seedBackend();
    const params = ALL_ACTIONS.map((action) => ({
      ...bodyOf(action, itemId),
      idToken: OWNER_TOKEN,
    }));
    for (const param of [{ date: DAY }, { type: 'options' }, ...params]) {
      expect(backend.doGet(param as unknown as Record<string, string>)).toEqual({
        error: '請登入後使用',
        code: 'UNAUTHORIZED',
      });
    }
  });
});
