import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  addProductionMeta,
  CSP_DIRECTIVES,
  productionHtmlPlugin,
} from '../../../vite-plugins/production-html';

const indexHtml = readFileSync('index.html', 'utf-8');

/** 取出建置後 index.html 的 CSP，拆成 { 指令: 來源[] } */
const cspOf = (html: string): Record<string, string[]> => {
  const content = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
  return Object.fromEntries(
    (content ?? '').split('; ').map((directive) => {
      const [name, ...sources] = directive.split(' ');
      return [name, sources];
    }),
  );
};

describe('正式站 index.html 的 CSP', () => {
  const html = addProductionMeta(indexHtml);
  const csp = cspOf(html);

  it('內容跟設定一致', () => {
    expect(csp).toEqual(CSP_DIRECTIVES);
  });

  it('script 不允許行內與 eval，也不放行整個網域或協定', () => {
    expect(csp['script-src']).toEqual(["'self'", 'https://accounts.google.com/gsi/client']);
    expect(csp['default-src']).toEqual(["'self'"]);
    expect(csp['object-src']).toEqual(["'none'"]);
    expect(csp['base-uri']).toEqual(["'self'"]);
    expect(csp['form-action']).toEqual(["'self'"]);
    for (const sources of Object.values(csp)) {
      expect(sources).not.toContain('*');
      expect(sources).not.toContain('https:');
    }
  });

  it('程式用到的外部網域都放行', () => {
    const connect = csp['connect-src'].join(' ');
    expect(connect).toContain('https://script.google.com');
    expect(connect).toContain('https://script.googleusercontent.com');
    const calendar = /https:\/\/cdn\.jsdelivr\.net\/[\w/]+/.exec(
      readFileSync('src/composables/useTaiwanHolidays.ts', 'utf-8'),
    )![0];
    expect(csp['connect-src'].some((source) => calendar.startsWith(source))).toBe(true);
    expect(readFileSync('src/composables/useGoogleAuth.ts', 'utf-8')).toContain(
      csp['script-src'][1],
    );
    expect(csp['style-src']).toContain('https://fonts.googleapis.com');
    expect(csp['font-src']).toContain('https://fonts.gstatic.com');
  });

  it('在 charset 後面、任何資源之前', () => {
    const position = html.indexOf('Content-Security-Policy');
    expect(position).toBeGreaterThan(html.indexOf('charset'));
    expect(position).toBeLessThan(html.indexOf('<link'));
    expect(position).toBeLessThan(html.indexOf('<script'));
  });

  it('只在正式建置加上，開發伺服器不受影響', () => {
    expect(indexHtml).not.toContain('Content-Security-Policy');
    expect(productionHtmlPlugin().apply).toBe('build');
  });

  it('index.html 的 charset 寫法改掉時建置失敗，不會默默少了 CSP', () => {
    expect(() => addProductionMeta('<html></html>')).toThrow('沒辦法加上 CSP');
  });
});

describe('app-commit', () => {
  it('有 commit 才加上', () => {
    expect(addProductionMeta(indexHtml, 'abc123')).toContain(
      '<meta name="app-commit" content="abc123" />',
    );
    expect(addProductionMeta(indexHtml)).not.toContain('app-commit');
  });
});
