/** 统一响应包 */
export interface ApiResponse<T = unknown> {
  code: number;
  data: T | null;
  message: string;
}
