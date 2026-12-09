import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { ProviderSafeView } from '@/api/types';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
}));

vi.mock('@/api', () => ({
  providerApi: { list: mocks.list },
}));

import { useProviderStore } from './provider';

function provider(id: number, isActive: boolean): ProviderSafeView {
  return {
    id,
    provider_type: 'github',
    name: `provider-${id}`,
    settings: {},
    is_active: isActive,
    created_at: '2026-12-08 00:00:00',
    updated_at: '2026-12-08 00:00:00',
  };
}

describe('provider store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    mocks.list.mockReset();
  });

  it('加载图床后自动选择第一个启用项并持久化', async () => {
    mocks.list.mockResolvedValue([provider(2, true), provider(1, false)]);
    const store = useProviderStore();

    await store.load();

    expect(store.loaded).toBe(true);
    expect(store.providers).toHaveLength(2);
    expect(store.current?.id).toBe(2);
    expect(localStorage.getItem('easyupload_current_provider')).toBe('2');
  });

  it('已加载时默认复用缓存，force=true 才重新请求', async () => {
    mocks.list.mockResolvedValue([provider(1, true)]);
    const store = useProviderStore();

    await store.load();
    await store.load();
    expect(mocks.list).toHaveBeenCalledTimes(1);

    await store.load(true);
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('本地记录的图床失效时回退到第一个启用项', async () => {
    localStorage.setItem('easyupload_current_provider', '99');
    mocks.list.mockResolvedValue([provider(2, true), provider(3, true)]);
    const store = useProviderStore();

    await store.load();

    expect(store.currentId).toBe(2);
    expect(localStorage.getItem('easyupload_current_provider')).toBe('2');
  });

  it('没有启用图床时 current 为 null', async () => {
    mocks.list.mockResolvedValue([provider(1, false)]);
    const store = useProviderStore();

    await store.load();

    expect(store.current).toBeNull();
    expect(store.hasProvider).toBe(false);
  });
});
