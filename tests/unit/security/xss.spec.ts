// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, type Ref } from 'vue';

import { useToast } from '@/composables/useToast';
import { makeItem, makeRecent } from '@/testing/fixtures';
import type { RecentItem, WorkItemOptions } from '@/types/work-item';
import { splitHighlight } from '@/utils/search-work-items';

import AppToast from '@/components/AppToast.vue';
import ClampText from '@/components/ClampText.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import DaySummaryModal from '@/components/DaySummaryModal.vue';
import HighlightText from '@/components/HighlightText.vue';
import OptionsManagerModal from '@/components/OptionsManagerModal.vue';
import WorkItemSearch from '@/components/WorkItemSearch.vue';
import WorkItemTable from '@/components/WorkItemTable.vue';

/**
 * 資安：使用者輸入、後端回傳的內容一律當文字顯示，不會變成 HTML 元素、事件處理器或可以點的連結。
 * 真的瀏覽器裡會不會執行在 e2e/security.e2e.ts
 */
const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  '<svg onload=alert(1)><a href="javascript:alert(1)">x</a></svg>',
  '"><iframe src="javascript:alert(1)"></iframe>',
  '" onmouseover="alert(1)" x="',
  "' onfocus='alert(1)' autofocus='",
  'javascript:alert(1)',
  '{{ constructor.constructor("alert(1)")() }}',
];

const mocks = vi.hoisted(() => ({
  options: null as unknown as Ref<WorkItemOptions | null>,
  recentItems: null as unknown as Ref<RecentItem[]>,
}));

vi.mock('@/composables/useOptions', async () => {
  const { ref } = await import('vue');
  mocks.options = ref<WorkItemOptions | null>(null);
  mocks.recentItems = ref<RecentItem[]>([]);
  return {
    useOptions: () => ({
      options: mocks.options,
      recentItems: mocks.recentItems,
      loading: ref(false),
      error: ref(null),
      fetchOptions: vi.fn(),
    }),
  };
});

vi.mock('@/composables/useAutoFill', async () => {
  const { ref } = await import('vue');
  return {
    useAutoFill: () => ({
      setting: ref({ enabled: false, url: '', name: '' }),
      fetchAutoFillSetting: vi.fn().mockResolvedValue(undefined),
    }),
  };
});

/** 畫面上沒有被注入的東西：危險元素、on 開頭的屬性、javascript: 網址 */
const expectInert = (): void => {
  expect(document.querySelectorAll('img, script, iframe, object, embed, base')).toHaveLength(0);
  for (const element of document.querySelectorAll('body *')) {
    for (const { name, value } of element.attributes) {
      expect(name).not.toMatch(/^on/i);
      if (/^(href|src|action|formaction|xlink:href)$/i.test(name)) {
        expect(value).not.toMatch(/^\s*javascript:/i);
      }
    }
  }
};

let wrapper: VueWrapper | null = null;
const show = (component: unknown, options: Record<string, unknown>): VueWrapper => {
  wrapper = mount(component as Parameters<typeof mount>[0], {
    attachTo: document.body,
    ...options,
  }) as VueWrapper;
  return wrapper;
};

beforeEach(() => {
  mocks.options.value = { 交辦單位: [], 交辦人員: [], 專案名稱: [], 專案Repo: [] };
  mocks.recentItems.value = [];
});

afterEach(() => {
  wrapper?.unmount();
  useToast().hideToast();
  document.body.innerHTML = '';
});

it('檢查方式本身有效：真的注入時抓得到', () => {
  document.body.innerHTML = '<p onclick="x()"></p>';
  expect(expectInert).toThrow();
  document.body.innerHTML = '<a href="javascript:x()"></a>';
  expect(expectInert).toThrow();
  document.body.innerHTML = '<div><img></div>';
  expect(expectInert).toThrow();
});

describe.each(PAYLOADS)('%s', (payload) => {
  it('WorkItemTable：每個文字欄位（含不認得的狀態）', () => {
    const item = makeItem({
      id: payload,
      交辦單位: payload,
      交辦人員: payload,
      專案名稱: payload,
      專案Repo: [payload],
      工作目標: payload,
      處理內容: payload,
      狀態: payload as never,
      預計期限: payload,
    });
    const table = show(WorkItemTable, {
      props: { items: [item], today: '2026-10-09', editable: true },
      global: { stubs: { VueDraggable: { template: '<div><slot /></div>' } } },
    });
    expect(table.text().split(payload).length - 1).toBeGreaterThanOrEqual(6);
    expectInert();
  });

  it('HighlightText：整段符合、部分符合', () => {
    for (const word of [payload, payload.slice(0, 4)]) {
      const text = show(HighlightText, { props: { segments: splitHighlight(payload, [word]) } });
      expect(document.body.textContent).toContain(payload);
      expectInert();
      text.unmount();
    }
  });

  it('ClampText：內容與 tooltip 全文', () => {
    show(ClampText, { props: { fullText: payload }, slots: { default: () => payload } });
    expect(document.body.textContent).toContain(payload);
    expectInert();
  });

  it('DaySummaryModal：只放進 Textarea', async () => {
    const items = [makeItem({ 工作目標: payload, 專案名稱: payload, 處理內容: payload })];
    const modal = show(DaySummaryModal, { props: { date: '2026-10-09', items, idToken: 'token' } });
    await flushPromises();
    expect(modal.get<HTMLTextAreaElement>('textarea').element.value).toContain(payload);
    expectInert();
  });

  it('搜尋建議：選項、近期紀錄、自己輸入的字', async () => {
    mocks.options.value = {
      交辦單位: [payload],
      交辦人員: [payload],
      專案名稱: [payload],
      專案Repo: [payload],
    };
    mocks.recentItems.value = [makeRecent({ 工作目標: payload })];
    const search = show(WorkItemSearch, { props: { modelValue: payload } });
    await search.get('input').trigger('focus');
    await search.get('input').trigger('input');
    expect(search.get('[role="listbox"]').text()).toContain(payload);
    expectInert();
  });

  it('選項清單管理', async () => {
    mocks.options.value = { 交辦單位: [payload], 交辦人員: [], 專案名稱: [], 專案Repo: [] };
    const modal = show(OptionsManagerModal, { props: { idToken: 'token' } });
    await flushPromises();
    await modal.get('.options-manager__category-btn').trigger('click');
    await flushPromises();
    expect(modal.get('.options-manager__item-value').text()).toBe(payload);
    expectInert();
  });

  it('Toast（後端的錯誤訊息）、確認對話框', async () => {
    const toast = show(AppToast, {});
    useToast().showToast(payload);
    await nextTick();
    expect(toast.text()).toContain(payload);
    expectInert();
    toast.unmount();
    const props = { title: payload, message: payload, confirmLabel: payload };
    const dialog = show(ConfirmDialog, { props });
    expect(dialog.text()).toContain(payload);
    expectInert();
  });
});
