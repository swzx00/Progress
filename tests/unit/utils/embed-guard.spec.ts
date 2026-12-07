// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { isEmbedded, showEmbeddedNotice } from '@/utils/embed-guard';

describe('isEmbedded', () => {
  it('直接開啟：不是嵌入', () => {
    expect(isEmbedded()).toBe(false);
  });

  it('最上層是別的視窗：是嵌入', () => {
    const top = {} as Window & typeof globalThis;
    expect(isEmbedded({ self: window, top })).toBe(true);
  });
});

describe('showEmbeddedNotice', () => {
  it('換成說明與開新分頁的連結', () => {
    const container = document.createElement('div');
    container.textContent = '原本的內容';
    showEmbeddedNotice(container, 'https://example.com/?q=<b>');

    expect(container.textContent).not.toContain('原本的內容');
    expect(container.textContent).toContain('不能在其他網頁裡使用');
    const link = container.querySelector('a');
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener');
    expect(link?.href).toBe('https://example.com/?q=%3Cb%3E');
    expect(container.querySelector('b')).toBeNull();
  });
});
