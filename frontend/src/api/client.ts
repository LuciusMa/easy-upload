import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import type { ApiResponse } from './types';
import { apiBaseUrl } from '@/config';

export class ApiError extends Error {
  constructor(
    public readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TOKEN_KEY = 'easyupload_token';

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
export const UPLOAD_REQUEST_TIMEOUT_MS = 300_000;

// baseURL 在请求拦截器里动态赋值，确保桌面端已从 Tauri 取到实际端口
export const client = axios.create({ timeout: DEFAULT_REQUEST_TIMEOUT_MS });

client.interceptors.request.use((config) => {
  config.baseURL = apiBaseUrl();
  const token = getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

client.interceptors.response.use(
  (resp) => {
    const body = resp.data as ApiResponse<unknown>;
    if (body && typeof body.code === 'number' && body.code !== 0) {
      return Promise.reject(new ApiError(body.code, body.message));
    }
    return resp;
  },
  (error: AxiosError<ApiResponse<unknown>>) => {
    if (error.response?.status === 401) {
      clearToken();
      if (!location.pathname.startsWith('/login')) {
        location.href = '/login';
      }
    }
    const body = error.response?.data;
    // 后端要求先修改初始密码：引导到改密页，保留 token
    if (body?.code === 2007 && !location.pathname.startsWith('/change-password')) {
      location.href = '/change-password';
    }
    const message = body?.message ?? error.message ?? '网络错误';
    const code = body?.code ?? error.response?.status ?? -1;
    return Promise.reject(new ApiError(code, message));
  },
);

async function unwrap<T>(promise: Promise<{ data: ApiResponse<T> }>): Promise<T> {
  const resp = await promise;
  return resp.data.data as T;
}

export function get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  return unwrap(client.get<ApiResponse<T>>(url, config));
}

export function post<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
  return unwrap(client.post<ApiResponse<T>>(url, data, config));
}

export function put<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
  return unwrap(client.put<ApiResponse<T>>(url, data, config));
}

export function del<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  return unwrap(client.delete<ApiResponse<T>>(url, config));
}
