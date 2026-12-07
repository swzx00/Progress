/**
 * 防嵌入：別的網頁用 iframe 嵌入正式站、疊上假畫面，可以騙人點到底下的按鈕（clickjacking）。
 * GitHub Pages 不能設 HTTP header，<meta> 的 CSP 又不支援 frame-ancestors，只能用程式判斷
 */
export function isEmbedded(win: Pick<Window, 'self' | 'top'> = window): boolean {
  return win.self !== win.top;
}

/** 被嵌入時不掛載畫面，只顯示說明與開新分頁的連結 */
export function showEmbeddedNotice(container: HTMLElement, url: string): void {
  const notice = document.createElement('div');
  notice.className = 'embedded-notice';

  const text = document.createElement('p');
  text.textContent = '為了安全，工作進度不能在其他網頁裡使用';

  const link = document.createElement('a');
  link.className = 'embedded-notice__link';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = '在新分頁開啟';

  notice.append(text, link);
  container.replaceChildren(notice);
}
