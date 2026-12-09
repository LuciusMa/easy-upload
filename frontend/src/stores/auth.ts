import { defineStore } from 'pinia';
import { authApi } from '@/api';
import { clearToken, getToken, setToken } from '@/api/client';

interface AuthState {
  token: string;
  username: string;
  authEnabled: boolean;
  initialized: boolean;
  deployMode: string;
  statusLoaded: boolean;
  /** 是否已从后端获取过当前用户信息 */
  meLoaded: boolean;
  /** 仍使用初始密码，必须先修改才能访问其他接口 */
  mustChangePassword: boolean;
}

export const useAuthStore = defineStore('auth', {
  state: (): AuthState => ({
    token: getToken(),
    username: '',
    authEnabled: true,
    initialized: true,
    deployMode: 'server',
    statusLoaded: false,
    meLoaded: false,
    mustChangePassword: false,
  }),
  getters: {
    loggedIn: (s) => !s.authEnabled || s.token !== '',
  },
  actions: {
    async loadStatus(force = false): Promise<void> {
      if (this.statusLoaded && !force) return;
      const status = await authApi.status();
      this.authEnabled = status.authEnabled;
      this.initialized = status.initialized;
      this.deployMode = status.deployMode;
      this.statusLoaded = true;
    },
    async loadMe(): Promise<void> {
      const me = await authApi.me();
      this.username = me.username;
      this.mustChangePassword = Boolean(me.mustChangePassword);
      this.meLoaded = true;
    },
    async initialize(username: string, password: string): Promise<void> {
      await authApi.initialize(username, password);
      this.initialized = true;
    },
    async login(username: string, password: string): Promise<void> {
      const result = await authApi.login(username, password);
      this.token = result.token;
      this.username = result.username;
      this.mustChangePassword = Boolean(result.mustChangePassword);
      this.meLoaded = true;
      setToken(result.token);
    },
    async changePassword(oldPassword: string, newPassword: string): Promise<void> {
      const result = await authApi.changePassword(oldPassword, newPassword);
      this.token = result.token;
      this.mustChangePassword = false;
      this.meLoaded = true;
      setToken(result.token);
    },
    logout(): void {
      this.token = '';
      this.username = '';
      this.mustChangePassword = false;
      this.meLoaded = false;
      clearToken();
    },
  },
});
