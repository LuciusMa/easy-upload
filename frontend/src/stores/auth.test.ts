import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  initialize: vi.fn(),
  login: vi.fn(),
  me: vi.fn(),
  changePassword: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
  clearToken: vi.fn(),
}));

vi.mock('@/api', () => ({
  authApi: {
    status: mocks.status,
    initialize: mocks.initialize,
    login: mocks.login,
    me: mocks.me,
    changePassword: mocks.changePassword,
  },
}));

vi.mock('@/api/client', () => ({
  getToken: mocks.getToken,
  setToken: mocks.setToken,
  clearToken: mocks.clearToken,
}));

import { useAuthStore } from './auth';

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    mocks.status.mockReset();
    mocks.initialize.mockReset();
    mocks.login.mockReset();
    mocks.me.mockReset();
    mocks.changePassword.mockReset();
    mocks.setToken.mockReset();
    mocks.clearToken.mockReset();
    mocks.getToken.mockReset();
    mocks.getToken.mockReturnValue('');
  });

  it('加载认证状态并缓存', async () => {
    mocks.status.mockResolvedValue({
      authEnabled: true,
      initialized: false,
      deployMode: 'server',
    });
    const store = useAuthStore();

    await store.loadStatus();
    await store.loadStatus();

    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(store.authEnabled).toBe(true);
    expect(store.initialized).toBe(false);
    expect(store.statusLoaded).toBe(true);
  });

  it('登录后保存 token 与用户名', async () => {
    mocks.login.mockResolvedValue({
      token: 'jwt-token',
      username: 'admin',
      mustChangePassword: false,
    });
    const store = useAuthStore();

    await store.login('admin', 'password123');

    expect(mocks.login).toHaveBeenCalledWith('admin', 'password123');
    expect(store.token).toBe('jwt-token');
    expect(store.username).toBe('admin');
    expect(store.mustChangePassword).toBe(false);
    expect(store.meLoaded).toBe(true);
    expect(mocks.setToken).toHaveBeenCalledWith('jwt-token');
  });

  it('使用初始密码登录时标记必须改密', async () => {
    mocks.login.mockResolvedValue({
      token: 'jwt-token',
      username: 'admin',
      mustChangePassword: true,
    });
    const store = useAuthStore();

    await store.login('admin', 'admin1234');

    expect(store.mustChangePassword).toBe(true);
  });

  it('loadMe 恢复强制改密状态', async () => {
    mocks.me.mockResolvedValue({ username: 'admin', mustChangePassword: true });
    const store = useAuthStore();

    await store.loadMe();

    expect(store.username).toBe('admin');
    expect(store.mustChangePassword).toBe(true);
    expect(store.meLoaded).toBe(true);
  });

  it('修改密码后保存新 token 并清除强制改密状态', async () => {
    mocks.changePassword.mockResolvedValue({ token: 'new-token' });
    const store = useAuthStore();
    store.mustChangePassword = true;

    await store.changePassword('admin1234', 'newpass1234');

    expect(mocks.changePassword).toHaveBeenCalledWith('admin1234', 'newpass1234');
    expect(store.token).toBe('new-token');
    expect(store.mustChangePassword).toBe(false);
    expect(mocks.setToken).toHaveBeenCalledWith('new-token');
  });

  it('初始化成功后标记 initialized', async () => {
    mocks.initialize.mockResolvedValue(null);
    const store = useAuthStore();

    await store.initialize('admin', 'password123');

    expect(store.initialized).toBe(true);
  });

  it('退出登录清空状态与本地 token', () => {
    const store = useAuthStore();
    store.token = 'jwt-token';
    store.username = 'admin';
    store.mustChangePassword = true;
    store.meLoaded = true;

    store.logout();

    expect(store.token).toBe('');
    expect(store.username).toBe('');
    expect(store.mustChangePassword).toBe(false);
    expect(store.meLoaded).toBe(false);
    expect(mocks.clearToken).toHaveBeenCalled();
  });

  it('loggedIn 在关闭认证或存在 token 时为 true', () => {
    const store = useAuthStore();

    store.authEnabled = true;
    store.token = '';
    expect(store.loggedIn).toBe(false);

    store.token = 'jwt-token';
    expect(store.loggedIn).toBe(true);

    store.authEnabled = false;
    store.token = '';
    expect(store.loggedIn).toBe(true);
  });
});
