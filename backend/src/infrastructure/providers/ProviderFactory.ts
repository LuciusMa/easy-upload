import type { IImageProvider } from '../../domain/IImageProvider.js';
import type { ProviderConfigRecord } from '../../domain/entities.js';
import { GitHubProvider } from './GitHubProvider.js';
import { CloudflareR2Provider } from './CloudflareR2Provider.js';
import { AppError, ErrorCode } from '../../shared/errors.js';

type ProviderCtor = new (
  record: ProviderConfigRecord,
  decryptFn: (payload: string) => string,
) => IImageProvider;

const registry = new Map<string, ProviderCtor>([
  ['github', GitHubProvider],
  ['cloudflare_r2', CloudflareR2Provider],
]);

/** 根据配置记录实例化 Provider（每次新建，避免凭证缓存过期问题） */
export function createProvider(
  record: ProviderConfigRecord,
  decryptFn: (payload: string) => string,
): IImageProvider {
  const ctor = registry.get(record.provider_type);
  if (!ctor) {
    throw new AppError(
      ErrorCode.PROVIDER_CONFIG_INVALID,
      `不支持的图床类型: ${record.provider_type}`,
      400,
    );
  }
  return new ctor(record, decryptFn);
}

export function supportedProviderTypes(): string[] {
  return [...registry.keys()];
}
