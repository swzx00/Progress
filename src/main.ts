import { createApp } from 'vue';

import App from './App.vue';
import { initTheme } from './composables/useTheme';
import router from './router';
import { isEmbedded, showEmbeddedNotice } from './utils/embed-guard';
import './styles/tokens.scss';
import './style.scss';

// 掛載前先套用深色／淺色，第一個畫面就是正確的主題
initTheme();

async function bootstrap(): Promise<void> {
  // 只擋正式版，本機開發在編輯器的預覽窗格（iframe）裡還能用
  const container = document.querySelector<HTMLElement>('#app');
  if (import.meta.env.PROD && container && isEmbedded()) {
    showEmbeddedNotice(container, window.location.href);
    return;
  }

  // VITE_ENABLE_MSW 沒設定時預設啟用（維持原本行為）；
  // 在 .env 設成 'false' 可以在 dev 模式下關掉 MSW，改打真的 Apps Script 網址。
  const shouldMockApi = import.meta.env.DEV && import.meta.env.VITE_ENABLE_MSW !== 'false';
  if (shouldMockApi) {
    const { worker } = await import('./mocks/browser');
    await worker.start({ onUnhandledRequest: 'bypass' });
  }
  createApp(App).use(router).mount('#app');
}

bootstrap();
