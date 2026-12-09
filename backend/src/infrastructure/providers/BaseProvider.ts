import type { IImageProvider, ListObjectsResult } from '../../domain/IImageProvider.js';
import type { ProviderConfigRecord } from '../../domain/entities.js';

/**
 * Provider 基类：持有配置记录与解密后的凭证，凭证解密延迟到首次使用。
 */
export abstract class BaseProvider implements IImageProvider {
  abstract readonly providerType: string;

  constructor(
    protected readonly record: ProviderConfigRecord,
    protected readonly decryptFn: (payload: string) => string,
  ) {}

  private cachedCredentials: unknown | null = null;

  protected credentials<T>(): T {
    if (this.cachedCredentials === null) {
      this.cachedCredentials = JSON.parse(this.decryptFn(this.record.credentials_encrypted));
    }
    return this.cachedCredentials as T;
  }

  protected settings<T>(): T {
    return JSON.parse(this.record.settings_json) as T;
  }

  /** 规范化自定义域名：去除协议前缀与尾部斜杠，统一以 https:// 拼接 */
  protected normalizeDomain(domain: string): string {
    return domain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }

  abstract upload(params: { file: Buffer; remoteKey: string; contentType: string }): Promise<{
    remoteKey: string;
    size: number;
    uploadedAt: Date;
  }>;
  abstract delete(remoteKey: string): Promise<void>;
  abstract listObjects(prefix?: string): Promise<ListObjectsResult>;
  abstract getOriginalURL(remoteKey: string): string;
  abstract getPreviewURL(remoteKey: string): string;
  abstract validateConfig(): Promise<boolean>;
}
