import type { Page } from '@playwright/test';
import type {
  FolderTreeNode,
  ImageRecord,
  ProviderSafeView,
} from '../src/api/types';

export const TOKEN_KEY = 'easyupload_token';
export const E2E_TOKEN = 'e2e-token';

/** 统一构造后端成功响应 { code, data, message } */
export function ok<T>(data: T): {
  status: number;
  contentType: string;
  body: string;
} {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 0, data, message: 'ok' }),
  };
}

export function provider(overrides: Partial<ProviderSafeView> = {}): ProviderSafeView {
  return {
    id: 1,
    provider_type: 'github',
    name: 'GitHub 主图床',
    settings: {},
    is_active: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function image(overrides: Partial<ImageRecord> = {}): ImageRecord {
  return {
    id: 1,
    provider_config_id: 1,
    folder_id: null,
    original_name: 'cat.png',
    remote_key: 'images/cat.png',
    preview_remote_key: 'previews/cat.webp',
    original_url: 'https://cdn.example.com/images/cat.png',
    preview_url: 'https://cdn.example.com/previews/cat.webp',
    original_size: 2048,
    preview_size: 512,
    content_type: 'image/png',
    width: 800,
    height: 600,
    folder_path: '',
    content_hash: null,
    tags: null,
    uploaded_at: '2026-01-01T00:00:00.000Z',
    last_synced_at: null,
    variants_generated: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export interface CommonApiOptions {
  providers?: ProviderSafeView[];
  folders?: FolderTreeNode[];
  status?: { authEnabled: boolean; initialized: boolean; deployMode: string };
}

/** 拦截路由守卫与布局需要的公共接口 */
export async function mockCommonApi(page: Page, options: CommonApiOptions = {}): Promise<void> {
  const {
    providers = [provider()],
    folders = [],
    status = { authEnabled: true, initialized: true, deployMode: 'server' },
  } = options;

  await page.route('**/api/auth/status', (route) => route.fulfill(ok(status)));
  await page.route('**/api/auth/me', (route) => route.fulfill(ok({ username: 'demo' })));
  await page.route('**/api/providers', (route) => route.fulfill(ok(providers)));
  await page.route('**/api/folders/tree**', (route) => route.fulfill(ok(folders)));
  await page.route('**/api/deletion-residuals**', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill(ok({ items: [], total: 0, page: 1, pageSize: 1 }));
    }
    return route.fallback();
  });
}

/** 每个导航前写入本地 token，模拟已登录 */
export async function loginAs(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, token }) => window.localStorage.setItem(key, token),
    { key: TOKEN_KEY, token: E2E_TOKEN },
  );
}
