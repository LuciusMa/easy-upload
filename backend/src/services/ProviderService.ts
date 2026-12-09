import type { IRepository, CreateProviderDTO } from '../domain/IRepository.js';
import type { ProviderConfigRecord } from '../domain/entities.js';
import type { IImageProvider } from '../domain/IImageProvider.js';
import { createProvider } from '../infrastructure/providers/ProviderFactory.js';
import { decrypt, encryptJson } from '../infrastructure/crypto/encryption.js';
import type { AppConfig } from '../config/index.js';
import { AppError, ErrorCode, NotFoundError } from '../shared/errors.js';

export interface ProviderSafeView {
  id: number;
  provider_type: string;
  name: string;
  settings: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * 图床配置管理服务。
 * 凭证在写入前加密；读取时永不返回密文。
 */
export class ProviderService {
  constructor(
    private readonly repo: IRepository,
    private readonly config: AppConfig,
  ) {}

  private decrypt = (payload: string): string => {
    return decrypt(payload, this.config.encryptionKey);
  };

  async create(input: {
    provider_type: string;
    name: string;
    credentials: Record<string, unknown>;
    settings: Record<string, unknown>;
  }): Promise<ProviderSafeView> {
    const dto: CreateProviderDTO = {
      provider_type: input.provider_type,
      name: input.name,
      credentials_encrypted: encryptJson(input.credentials, this.config.encryptionKey),
      settings_json: JSON.stringify(input.settings),
    };
    const record = await this.repo.provider.create(dto);
    return this.toSafeView(record);
  }

  async list(): Promise<ProviderSafeView[]> {
    const records = await this.repo.provider.findAll(false);
    return records.map((r) => this.toSafeView(r));
  }

  async get(id: number): Promise<ProviderSafeView> {
    const record = await this.mustGet(id);
    return this.toSafeView(record);
  }

  async update(
    id: number,
    input: {
      name?: string;
      credentials?: Record<string, unknown>;
      settings?: Record<string, unknown>;
      is_active?: boolean;
    },
  ): Promise<ProviderSafeView> {
    await this.mustGet(id);
    await this.repo.provider.update(id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.credentials !== undefined
        ? { credentials_encrypted: encryptJson(input.credentials, this.config.encryptionKey) }
        : {}),
      ...(input.settings !== undefined ? { settings_json: JSON.stringify(input.settings) } : {}),
      ...(input.is_active !== undefined ? { is_active: input.is_active ? 1 : 0 } : {}),
    });
    return this.get(id);
  }

  async remove(id: number): Promise<void> {
    await this.mustGet(id);
    await this.repo.provider.delete(id);
  }

  /** 测试连接（停用的配置也允许测试，便于先验证再启用） */
  async test(id: number): Promise<{ ok: boolean; message: string }> {
    const record = await this.mustGet(id);
    try {
      const provider = createProvider(record, this.decrypt);
      const ok = await provider.validateConfig();
      return ok
        ? { ok: true, message: '连接成功' }
        : { ok: false, message: '连接失败，请检查配置' };
    } catch (e) {
      // Provider 已给出可读原因时直接透出，避免再拼一层「连接失败」
      if (e instanceof AppError) {
        return { ok: false, message: e.message };
      }
      const err = e as Error & { $metadata?: { httpStatusCode?: number } };
      const status = err.$metadata?.httpStatusCode;
      const detail = status ? `${err.message || err.name} (HTTP ${status})` : err.message;
      return { ok: false, message: `连接失败: ${detail}` };
    }
  }

  /** 供其他服务实例化 Provider 使用 */
  instantiate(record: ProviderConfigRecord): IImageProvider {
    if (!record.is_active) {
      throw new AppError(ErrorCode.PROVIDER_CONFIG_INVALID, '该图床配置已停用', 400);
    }
    return createProvider(record, this.decrypt);
  }

  async getRecord(id: number): Promise<ProviderConfigRecord> {
    return this.mustGet(id);
  }

  private async mustGet(id: number): Promise<ProviderConfigRecord> {
    const record = await this.repo.provider.findById(id);
    if (!record) throw new NotFoundError('图床配置', id);
    return record;
  }

  private toSafeView(record: ProviderConfigRecord): ProviderSafeView {
    return {
      id: record.id,
      provider_type: record.provider_type,
      name: record.name,
      settings: JSON.parse(record.settings_json) as Record<string, unknown>,
      is_active: record.is_active === 1,
      created_at: record.created_at,
      updated_at: record.updated_at,
    };
  }
}
