/**
 * 统一 API 响应包格式。
 */
export interface ApiResponse<T = unknown> {
  code: number;
  data: T | null;
  message: string;
}

export function ok<T>(data: T, message = 'ok'): ApiResponse<T> {
  return { code: 0, data, message };
}

export function fail(code: number, message: string): ApiResponse<null> {
  return { code, data: null, message };
}
