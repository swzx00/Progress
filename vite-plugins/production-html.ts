import type { Plugin } from 'vite';

/**
 * 正式站的 Content-Security-Policy：只允許清單裡的來源，萬一有惡意腳本混進頁面也載不進來、資料傳不出去。
 * 新增外部資源（script、字型、圖片、API 網域）時要同步改這裡，不然正式站會被瀏覽器擋下來，
 * 而且本機 npm run dev 不套用 CSP、測不出來。
 * GitHub Pages 不能設 HTTP header，所以用 <meta>（frame-ancestors、report-uri 在 <meta> 裡無效）
 */
export const CSP_DIRECTIVES: Record<string, readonly string[]> = {
  'default-src': ["'self'"],
  // Google 登入
  'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
  // 'unsafe-inline'：Naive UI 執行時插入 <style>、Vue 的 :style
  'style-src': [
    "'self'",
    "'unsafe-inline'",
    'https://fonts.googleapis.com',
    'https://accounts.google.com/gsi/style',
  ],
  'font-src': ['https://fonts.gstatic.com'],
  'img-src': ["'self'", 'data:', 'https://*.googleusercontent.com'],
  'connect-src': [
    "'self'",
    // Apps Script：先打 script.google.com，302 轉址到 script.googleusercontent.com
    'https://script.google.com',
    'https://script.googleusercontent.com',
    // Google 登入
    'https://accounts.google.com/gsi/',
    // 台灣國定假日（ruyut/TaiwanCalendar）
    'https://cdn.jsdelivr.net/gh/ruyut/TaiwanCalendar/',
  ],
  'frame-src': ['https://accounts.google.com/gsi/'],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
};

export const buildCsp = (): string =>
  Object.entries(CSP_DIRECTIVES)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');

const CHARSET = '<meta charset="UTF-8" />';

/**
 * 在 index.html 加上 CSP 與這一版的 commit（給部署後的冒煙測試確認新版上線了沒，沒有 commit 就不加）。
 * 放在 charset 後面：charset 要在檔案前 1024 bytes，CSP 要在任何資源之前才管得到
 */
export const addProductionMeta = (html: string, commit?: string): string => {
  if (!html.includes(CHARSET)) throw new Error(`index.html 找不到 ${CHARSET}，沒辦法加上 CSP`);
  const tags = [
    CHARSET,
    `<meta http-equiv="Content-Security-Policy" content="${buildCsp()}" />`,
    ...(commit ? [`<meta name="app-commit" content="${commit}" />`] : []),
  ];
  return html.replace(CHARSET, () => tags.join('\n    '));
};

/** 只在正式建置時作用，npm run dev（HMR、MSW）不受影響 */
export const productionHtmlPlugin = (commit?: string): Plugin => ({
  name: 'production-html',
  apply: 'build',
  transformIndexHtml: (html) => addProductionMeta(html, commit),
});
