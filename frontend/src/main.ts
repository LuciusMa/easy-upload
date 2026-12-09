import { createApp } from 'vue';
import { createPinia } from 'pinia';
import naive from 'naive-ui';
import App from './App.vue';
import { router } from './router';
import { initDesktopRuntime } from './config';
import './style.css';

// ===== 启动诊断 =====
// 在 mount 之前把任何错误都写到 DOM 上，防止白屏无处可查
function showBootError(err: unknown): void {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  const pre = document.createElement('pre');
  pre.style.cssText =
    'position:fixed;inset:0;background:#111;color:#f66;padding:16px;' +
    'white-space:pre-wrap;font:13px/1.5 Menlo,Consolas,monospace;z-index:99999;';
  pre.textContent = 'EasyUpload 启动失败:\n\n' + msg;
  document.body.appendChild(pre);
  console.error('[boot error]', err);
}

window.addEventListener('error', (e) => showBootError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  showBootError(e.reason);
});

async function bootstrap(): Promise<void> {
  // 先拿到 sidecar 实际端口，再初始化 API 客户端与路由
  await initDesktopRuntime();
  if (import.meta.env.DEV) {
    console.log('[boot] isDesktop:', '__TAURI_INTERNALS__' in window, 'location:', location.href);
  }

  const app = createApp(App);
  app.use(createPinia());
  app.use(router);
  app.use(naive);
  app.mount('#app');

  if (import.meta.env.DEV) {
    console.log('[boot] Vue mounted');
  }
}

bootstrap().catch(showBootError);
