import { describe, expect, it } from 'vitest';

import { makeItem } from '@/testing/fixtures';

import { LEAVE_HALF_DAY_HOURS, buildDaySummary, extractTaskCode } from '@/utils/day-summary';

describe('extractTaskCode', () => {
  it.each([
    ['#7902 修正登入', '#7902'],
    ['#12345 修正登入', '#12345'],
    ['T1234 調整版面', 'T1234'],
    ['  #7902 前面有空白', '#7902'],
    ['#7902', '#7902'],
  ])('「%s」→ %s', (target, code) => {
    expect(extractTaskCode(target)).toBe(code);
  });

  it.each([
    ['#123 太短'],
    ['#123456 太長（後面還接數字）'],
    ['修正 #7902 不在開頭'],
    ['t1234 小寫 t'],
    ['T12 太短'],
    [''],
  ])('「%s」不算單號', (target) => {
    expect(extractTaskCode(target)).toBe('');
  });
});

describe('buildDaySummary', () => {
  it('CLAUDE.md 範例', () => {
    const items = [
      makeItem({
        項次: 1,
        專案Repo: ['web-components-vue3/notify-message-recruit'],
        工作目標: '即時通',
        處理內容: '即時通測試',
      }),
      makeItem({
        項次: 2,
        專案Repo: ['release_source'],
        工作目標: '#7902 工單',
        處理內容: '與 PM 確認工單內容',
      }),
    ];
    expect(buildDaySummary(items)).toBe(
      [
        '1.web-components-vue3/notify-message-recruit',
        '- 即時通測試',
        '2.release_source #7902',
        '- 與 PM 確認工單內容',
      ].join('\n'),
    );
  });

  it('排除請假（未滿半天）與專案名稱「會議討論」，照項次排序後重新編號', () => {
    const items = [
      makeItem({ 項次: 4, 專案名稱: 'D' }),
      makeItem({ 項次: 1, 專案名稱: '會議討論' }),
      makeItem({ 項次: 2, 狀態: '休假', 專案名稱: '休假' }),
      makeItem({ 項次: 3, 專案名稱: 'C' }),
    ];
    expect(buildDaySummary(items)).toBe('1.C\n2.D');
  });

  it('「會議討論」要完全相同才排除', () => {
    expect(buildDaySummary([makeItem({ 專案名稱: '會議討論準備' })])).toBe('1.會議討論準備');
  });

  it('多個 Repo 用逗號串', () => {
    expect(buildDaySummary([makeItem({ 專案Repo: ['AAA', 'BBBB'] })])).toBe('1.AAA,BBBB');
  });

  it('沒有 Repo 放專案名稱，不加單號', () => {
    expect(buildDaySummary([makeItem({ 專案名稱: '官網', 工作目標: '#7902 修正' })])).toBe(
      '1.官網',
    );
  });

  it('沒有 Repo 也沒有專案名稱放工作目標', () => {
    expect(buildDaySummary([makeItem({ 專案名稱: ' ', 工作目標: ' 首頁改版 ' })])).toBe(
      '1.首頁改版',
    );
  });

  it('處理內容每一行加「- 」，略過空行，已經是「-」開頭的維持原樣', () => {
    const item = makeItem({ 處理內容: '第一行\n\n  第二行  \n- 已有符號\n-緊貼' });
    expect(buildDaySummary([item])).toBe(
      ['1.官網改版', '- 第一行', '- 第二行', '- 已有符號', '-緊貼'].join('\n'),
    );
  });

  it('沒有紀錄回空字串', () => {
    expect(buildDaySummary([])).toBe('');
  });

  it('沒有請假、只有會議討論：維持不列（空字串）', () => {
    expect(buildDaySummary([makeItem({ 專案名稱: '會議討論', 處理內容: '部門週會' })])).toBe('');
  });
});

describe('buildDaySummary：請假', () => {
  const leave = (項次: number, 今日工時: number) =>
    makeItem({ id: `leave-${項次}`, 項次, 狀態: '休假', 專案名稱: '', 工作目標: '特休', 今日工時 });
  const progress = (項次: number) =>
    makeItem({
      id: `work-${項次}`,
      項次,
      專案Repo: ['Progress'],
      工作目標: '#1234 本日總結',
      處理內容: '修正本日總結請假顯示',
      今日工時: 4,
    });
  const work = (項次: number, 專案名稱: string) =>
    makeItem({ id: `work-${項次}`, 項次, 專案名稱, 今日工時: 1 });
  const PROGRESS = '1.Progress #1234\n- 修正本日總結請假顯示';

  it('半天門檻是 3.5 小時', () => {
    expect(LEAVE_HALF_DAY_HOURS).toBe(3.5);
  });

  it('只有請假：「請假」（不管時數）', () => {
    expect(buildDaySummary([leave(1, 8)])).toBe('請假');
    expect(buildDaySummary([leave(1, 1)])).toBe('請假');
    expect(buildDaySummary([leave(1, 2), leave(2, 2)])).toBe('請假');
  });

  it('請假未滿 3.5 小時：只有總結', () => {
    expect(buildDaySummary([leave(1, 1), progress(2)])).toBe(PROGRESS);
    expect(buildDaySummary([leave(1, 3.25), progress(2)])).toBe(PROGRESS);
    expect(buildDaySummary([progress(1), leave(2, 3.49)])).toBe(PROGRESS);
  });

  it('一筆請假、項次比其他紀錄都小：最前面「上午請假」，空一行接總結', () => {
    expect(buildDaySummary([leave(1, 3.5), progress(2)])).toBe(`上午請假\n\n${PROGRESS}`);
    expect(buildDaySummary([progress(3), leave(1, 4), work(2, '會議討論')])).toBe(
      `上午請假\n\n${PROGRESS}`,
    );
  });

  it('一筆請假、項次比其他紀錄都大：總結後空一行加「下午請假」', () => {
    expect(buildDaySummary([progress(1), leave(2, 4)])).toBe(`${PROGRESS}\n\n下午請假`);
    expect(buildDaySummary([work(2, '會議討論'), progress(1), leave(3, 7.75)])).toBe(
      `${PROGRESS}\n\n下午請假`,
    );
  });

  it('一筆請假夾在中間：最後「請假 N 小時」', () => {
    expect(buildDaySummary([work(1, '官網'), leave(2, 4), work(3, '會員')])).toBe(
      '1.官網\n2.會員\n\n請假 4 小時',
    );
    // 夾在會議討論與工作之間也算中間（位置看所有非請假紀錄，含會議討論）
    expect(buildDaySummary([work(1, '會議討論'), leave(2, 4), progress(3)])).toBe(
      `${PROGRESS}\n\n請假 4 小時`,
    );
  });

  it('多筆請假合計達 3.5 小時：不管位置都是最後「請假 N 小時」', () => {
    expect(buildDaySummary([leave(1, 2), leave(2, 2), progress(3)])).toBe(
      `${PROGRESS}\n\n請假 4 小時`,
    );
    expect(buildDaySummary([leave(1, 2), progress(2), leave(3, 1.5)])).toBe(
      `${PROGRESS}\n\n請假 3.5 小時`,
    );
    expect(buildDaySummary([progress(1), leave(2, 1.75), leave(3, 2)])).toBe(
      `${PROGRESS}\n\n請假 3.75 小時`,
    );
  });

  it('多筆請假合計未滿 3.5 小時：只有總結', () => {
    expect(buildDaySummary([leave(1, 1.5), progress(2), leave(3, 1.75)])).toBe(PROGRESS);
  });

  it('請假達每日工時又有其他紀錄：最後「請假 N 小時」', () => {
    expect(buildDaySummary([leave(1, 8), work(2, '官網')])).toBe('1.官網\n\n請假 8 小時');
    expect(buildDaySummary([work(1, '官網'), leave(2, 8)])).toBe('1.官網\n\n請假 8 小時');
  });

  it('時數格式：整數不帶 .0，小數去掉尾端 0', () => {
    expect(buildDaySummary([work(1, 'A'), leave(2, 4.5), work(3, 'B')])).toBe(
      '1.A\n2.B\n\n請假 4.5 小時',
    );
    expect(buildDaySummary([work(1, 'A'), leave(2, 3.75), work(3, 'B')])).toBe(
      '1.A\n2.B\n\n請假 3.75 小時',
    );
  });

  it('有請假、其他紀錄全是會議討論：會議討論照樣列出', () => {
    const meeting = makeItem({ id: 'm', 項次: 2, 專案名稱: '會議討論', 處理內容: '部門週會' });
    expect(buildDaySummary([leave(1, 4), meeting])).toBe('上午請假\n\n1.會議討論\n- 部門週會');
    // 請假未滿半天也一樣列出會議討論
    expect(buildDaySummary([leave(1, 1), meeting])).toBe('1.會議討論\n- 部門週會');
  });

  it('有請假、會議討論以外還有其他工作：會議討論照舊不列', () => {
    expect(buildDaySummary([leave(1, 1), work(2, '會議討論'), work(3, '官網')])).toBe('1.官網');
  });
});
