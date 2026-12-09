import type { IRepository } from '../domain/IRepository.js';
import type { DeletionResidualRecord } from '../domain/entities.js';
import { collectDeleteTargets } from '../domain/deletion.js';
import type { ProviderService } from './ProviderService.js';
import { QUERY_ALL_LIMIT } from '../domain/limits.js';
import type { Logger } from '../shared/logger.js';

export interface ResidualListResult {
  items: DeletionResidualRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ResidualRetryResult {
  id: number;
  remoteKey: string;
  status: 'resolved' | 'failed';
  error?: string;
}

/**
 * 删除残留清理服务。
 * 删除时远端失败的派生文件会记录为 residual，由这里统一重试或标记已恢复。
 */
export class ResidualService {
  constructor(
    private readonly repo: IRepository,
    private readonly providerService: ProviderService,
    private readonly logger: Logger,
  ) {}

  async listResiduals(
    providerConfigId: number,
    status: 'pending' | 'resolved' = 'pending',
    page = 1,
    pageSize = 50,
  ): Promise<ResidualListResult> {
    const filter = { providerConfigId, status };
    const [items, total] = await Promise.all([
      this.repo.deletionResidual.findAll({
        ...filter,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
      this.repo.deletionResidual.count(filter),
    ]);
    return { items, total, page, pageSize };
  }

  async retryResiduals(
    providerConfigId: number,
    ids?: number[],
  ): Promise<ResidualRetryResult[]> {
    const record = await this.providerService.getRecord(providerConfigId);
    const provider = this.providerService.instantiate(record);

    let rows: DeletionResidualRecord[];
    if (ids && ids.length > 0) {
      const found = await Promise.all(ids.map((id) => this.repo.deletionResidual.findById(id)));
      rows = found.filter(
        (r): r is DeletionResidualRecord =>
          r !== null && r.provider_config_id === providerConfigId && r.status === 'pending',
      );
    } else {
      rows = await this.repo.deletionResidual.findAll({
        providerConfigId,
        status: 'pending',
        limit: QUERY_ALL_LIMIT,
      });
    }

    const results: ResidualRetryResult[] = [];
    for (const row of rows) {
      if (await this.isKeyInUse(row)) {
        await this.repo.deletionResidual.markResolved(row.id);
        results.push({ id: row.id, remoteKey: row.remote_key, status: 'resolved' });
        continue;
      }

      try {
        await provider.delete(row.remote_key);
        await this.repo.deletionResidual.markResolved(row.id);
        results.push({ id: row.id, remoteKey: row.remote_key, status: 'resolved' });
      } catch (e) {
        const message = (e as Error).message;
        await this.repo.deletionResidual.markFailed(row.id, message);
        results.push({ id: row.id, remoteKey: row.remote_key, status: 'failed', error: message });
      }
    }

    if (results.some((r) => r.status === 'failed')) {
      this.logger.warn('残留清理部分失败', {
        providerConfigId,
        failed: results.filter((r) => r.status === 'failed').length,
      });
    }

    return results;
  }

  /**
   * 残留文件是否已经被新的图片记录重新使用。
   * 命中时直接标记 resolved，绝不能删除，避免误删新图。
   */
  private async isKeyInUse(row: DeletionResidualRecord): Promise<boolean> {
    const direct = await this.repo.image.findByRemoteKey(row.provider_config_id, row.remote_key);
    if (direct) return true;

    const original = await this.repo.image.findByRemoteKey(
      row.provider_config_id,
      row.original_remote_key,
    );
    if (!original) return false;

    return collectDeleteTargets(original).some((target) => target.remoteKey === row.remote_key);
  }
}
