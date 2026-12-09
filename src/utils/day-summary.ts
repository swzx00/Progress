import { isLeaveItem, type WorkItem } from '@/types/work-item';
import { WORK_HOURS_DAILY_STANDARD } from '@/utils/work-hours';

/** 不列進本日總結的專案名稱（完全相同才排除）；當天有請假、其他紀錄全是這些專案時例外，照樣列出 */
const EXCLUDED_PROJECTS = ['會議討論'];

/** 工作目標開頭的單號：「#」或「T」加 4–5 位數字（後面不能再接數字） */
const TASK_CODE_PATTERN = /^(#\d{4,5}|T\d{4,5})(?!\d)/;

/**
 * 請假合計達到這個時數才在本日總結寫出請假（半天），未滿就不寫
 * （AutoFill.gs 的 LEAVE_HALF_DAY_HOURS 手動同步）
 */
export const LEAVE_HALF_DAY_HOURS = 3.5;

/** 工作目標開頭是單號就回傳單號，否則回傳空字串 */
export const extractTaskCode = (target: string): string =>
  TASK_CODE_PATTERN.exec(target.trim())?.[1] ?? '';

/**
 * 第一行標題：有 Repo 放 Repo（逗號串，同 Sheet 格式），工作目標開頭有單號就接在後面；
 * 沒有 Repo 放專案名稱，再沒有放工作目標（這兩種情況不加單號）
 */
const buildHeading = (item: WorkItem): string => {
  const repos = item.專案Repo.join(',');
  if (repos) return [repos, extractTaskCode(item.工作目標)].filter(Boolean).join(' ');
  return item.專案名稱.trim() || item.工作目標.trim();
};

/** 處理內容每一行（略過空行）前面加「- 」，本身已經是「-」開頭的維持原樣 */
const buildBodyLines = (content: string): string[] =>
  content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.startsWith('-') ? line : `- ${line}`));

const isExcludedProject = (item: WorkItem): boolean =>
  EXCLUDED_PROJECTS.includes(item.專案名稱.trim());

/** 時數都是 0.25 的倍數，四捨五入到小數兩位避免浮點誤差；轉成文字時整數不帶 .0、小數去掉尾端的 0 */
const roundHours = (n: number): number => Math.round(n * 100) / 100;

/** 照項次排序後重新從 1 編號，每筆一段：「N.標題」＋處理內容每行「- 」 */
const buildItemsText = (items: WorkItem[]): string =>
  [...items]
    .sort((a, b) => a.項次 - b.項次)
    .map((item, index) =>
      [`${index + 1}.${buildHeading(item)}`, ...buildBodyLines(item.處理內容)].join('\n'),
    )
    .join('\n');

/**
 * 請假那一行與位置（others 不是空的、請假合計已達半天時才呼叫）：
 * - 只有一筆請假、未滿每日工時，項次比所有其他紀錄都小 →「上午請假」放最前面
 * - 只有一筆請假、未滿每日工時，項次比所有其他紀錄都大 →「下午請假」放最後面
 * - 其他（一筆夾在中間、多筆、達到每日工時）→ 最後面「請假 N 小時」
 */
const buildLeaveLine = (
  leaves: WorkItem[],
  others: WorkItem[],
  leaveHours: number,
): { text: string; position: 'before' | 'after' } => {
  const [leave] = leaves;
  if (leaves.length === 1 && leave && leaveHours < WORK_HOURS_DAILY_STANDARD) {
    const indexes = others.map((item) => item.項次);
    if (leave.項次 < Math.min(...indexes)) return { text: '上午請假', position: 'before' };
    if (leave.項次 > Math.max(...indexes)) return { text: '下午請假', position: 'after' };
  }
  return { text: `請假 ${String(leaveHours)} 小時`, position: 'after' };
};

/**
 * 本日總結（使用者決定，2026-12-09；AutoFill.gs 的 buildDaySummary_ 手動同步）：
 * - 工作紀錄（請假以外）照項次排序後重新從 1 編號，每筆一段：第一行「N.標題」（編號後面不空格，
 *   標題規則見 buildHeading），下面每行是處理內容的一行，前面加「- 」；沒有處理內容就只有第一行。
 *   專案名稱「會議討論」不列，例外是當天有請假、其他紀錄全是會議討論時照樣列出
 * - 沒有請假：只有上面的總結
 * - 只有請假、沒有其他紀錄：只有「請假」
 * - 請假合計（所有請假的今日工時）未滿 LEAVE_HALF_DAY_HOURS：不寫請假，只有總結
 * - 達到 LEAVE_HALF_DAY_HOURS：照 buildLeaveLine 加一行請假，跟總結之間空一行
 */
export const buildDaySummary = (items: WorkItem[]): string => {
  const leaves = items.filter(isLeaveItem);
  const others = items.filter((item) => !isLeaveItem(item));
  if (leaves.length === 0) return buildItemsText(others.filter((item) => !isExcludedProject(item)));
  if (others.length === 0) return '請假';

  const listed = others.every(isExcludedProject)
    ? others
    : others.filter((item) => !isExcludedProject(item));
  const summary = buildItemsText(listed);
  const leaveHours = roundHours(
    leaves.reduce((sum, item) => sum + (Number(item.今日工時) || 0), 0),
  );
  if (leaveHours < LEAVE_HALF_DAY_HOURS) return summary;

  const leaveLine = buildLeaveLine(leaves, others, leaveHours);
  const parts =
    leaveLine.position === 'before' ? [leaveLine.text, summary] : [summary, leaveLine.text];
  return parts.filter(Boolean).join('\n\n');
};
