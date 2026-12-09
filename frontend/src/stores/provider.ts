import { defineStore } from 'pinia';
import { providerApi } from '@/api';
import type { ProviderSafeView } from '@/api/types';

const CURRENT_KEY = 'easyupload_current_provider';

interface ProviderState {
  providers: ProviderSafeView[];
  currentId: number;
  loaded: boolean;
}

export const useProviderStore = defineStore('provider', {
  state: (): ProviderState => ({
    providers: [],
    currentId: Number(localStorage.getItem(CURRENT_KEY) ?? 0),
    loaded: false,
  }),
  getters: {
    active: (s): ProviderSafeView[] => s.providers.filter((p) => p.is_active),
    current: (s): ProviderSafeView | null =>
      s.providers.find((p) => p.id === s.currentId && p.is_active) ??
      s.providers.find((p) => p.is_active) ??
      null,
    hasProvider: (s): boolean => s.providers.some((p) => p.is_active),
  },
  actions: {
    async load(force = false): Promise<void> {
      if (this.loaded && !force) return;
      this.providers = await providerApi.list();
      this.loaded = true;
      if (this.current && this.currentId !== this.current.id) {
        this.setCurrent(this.current.id);
      }
    },
    setCurrent(id: number): void {
      this.currentId = id;
      localStorage.setItem(CURRENT_KEY, String(id));
    },
  },
});
