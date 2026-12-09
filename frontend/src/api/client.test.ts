import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AxiosError, InternalAxiosRequestConfig, AxiosResponse } from 'axios';
import { client, get, getToken, setToken, clearToken, ApiError } from './client';

/**
 * 特征测试：锁定 Axios 客户端当前行为——token 注入、响应解包、
 * 业务错误码转 ApiError、401 清理 token、网络错误兜底。
 */

const originalAdapter = client.defaults.adapter;

function useAdapter(
  handler: (config: InternalAxiosRequestConfig) => Promise<AxiosResponse> | AxiosResponse,
): void {
  client.defaults.adapter = async (config) => handler(config);
}

function response(data: unknown, status = 200): AxiosResponse {
  return {
    data,
    status,
    statusText: 'OK',
    headers: {},
    config: {} as AxiosResponse['config'],
  };
}

function httpError(status: number, data: unknown, message = 'Request failed'): AxiosError {
  const error = new Error(message) as AxiosError;
  error.isAxiosError = true;
  error.config = {} as InternalAxiosRequestConfig;
  error.response = {
    data,
    status,
    statusText: '',
    headers: {},
    config: {} as InternalAxiosRequestConfig,
  };
  return error;
}

function networkError(message = 'Network Error'): AxiosError {
  const error = new Error(message) as AxiosError;
  error.isAxiosError = true;
  error.config = {} as InternalAxiosRequestConfig;
  return error;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  client.defaults.adapter = originalAdapter;
  window.history.replaceState({}, '', '/');
});

describe('token 存取', () => {
  it('set / get / clear 使用 localStorage', () => {
    expect(getToken()).toBe('');
    setToken('jwt-token');
    expect(getToken()).toBe('jwt-token');
    expect(localStorage.getItem('easyupload_token')).toBe('jwt-token');
    clearToken();
    expect(getToken()).toBe('');
  });
});

describe('请求拦截器', () => {
  it('存在 token 时自动附加 Authorization', async () => {
    setToken('jwt-token');
    let captured: InternalAxiosRequestConfig | null = null;
    useAdapter((config) => {
      captured = config;
      return response({ code: 0, data: null, message: 'ok' });
    });

    await get('/api/test');

    const auth = captured!.headers?.Authorization ?? captured!.headers?.authorization;
    expect(auth).toBe('Bearer jwt-token');
  });

  it('没有 token 时不附加 Authorization', async () => {
    let captured: InternalAxiosRequestConfig | null = null;
    useAdapter((config) => {
      captured = config;
      return response({ code: 0, data: null, message: 'ok' });
    });

    await get('/api/test');

    const auth = captured!.headers?.Authorization ?? captured!.headers?.authorization;
    expect(auth).toBeUndefined();
  });
});

describe('响应处理', () => {
  it('code=0 时解包返回 data', async () => {
    useAdapter(() => response({ code: 0, data: { value: 42 }, message: 'ok' }));
    await expect(get<{ value: number }>('/api/test')).resolves.toEqual({ value: 42 });
  });

  it('业务错误码转为 ApiError', async () => {
    useAdapter(() => response({ code: 1004, data: null, message: '资源不存在' }));
    await expect(get('/api/test')).rejects.toMatchObject({
      name: 'ApiError',
      code: 1004,
      message: '资源不存在',
    });
  });

  it('HTTP 401 清理本地 token 并抛出 ApiError', async () => {
    setToken('expired-token');
    // 已在登录页，避免 jsdom 执行真实跳转
    window.history.pushState({}, '', '/login');
    useAdapter(() => Promise.reject(httpError(401, { code: 2004, message: '缺少登录凭证' })));

    await expect(get('/api/protected')).rejects.toBeInstanceOf(ApiError);
    expect(getToken()).toBe('');
    await expect(get('/api/protected')).rejects.toMatchObject({ code: 2004 });
  });

  it('网络错误兜底为 code=-1 的 ApiError', async () => {
    useAdapter(() => Promise.reject(networkError()));
    await expect(get('/api/test')).rejects.toMatchObject({
      name: 'ApiError',
      code: -1,
      message: 'Network Error',
    });
  });
});
