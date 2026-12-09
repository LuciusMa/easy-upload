import type { IRepository } from '../domain/IRepository.js';
import { STATS_QUERY_LIMIT } from '../domain/limits.js';

export interface StatsOverview {
  totalImages: number;
  totalSize: number;
  totalPreviewSize: number;
  byProvider: { providerConfigId: number; count: number; size: number }[];
}

/**
 * 用量统计服务（MVP 仅提供数据接口，UI 面板不在 MVP 范围）。
 */
export class StatsService {
  constructor(private readonly repo: IRepository) {}

  async overview(providerConfigId?: number): Promise<StatsOverview> {
    const filter = providerConfigId !== undefined ? { providerConfigId } : {};
    const images = await this.repo.image.findAll({ ...filter, limit: STATS_QUERY_LIMIT });
    const byProvider = new Map<number, { count: number; size: number }>();
    let totalSize = 0;
    let totalPreviewSize = 0;
    for (const img of images) {
      totalSize += img.original_size;
      totalPreviewSize += img.preview_size ?? 0;
      const entry = byProvider.get(img.provider_config_id) ?? { count: 0, size: 0 };
      entry.count++;
      entry.size += img.original_size;
      byProvider.set(img.provider_config_id, entry);
    }
    return {
      totalImages: images.length,
      totalSize,
      totalPreviewSize,
      byProvider: [...byProvider.entries()].map(([providerConfigId, v]) => ({
        providerConfigId,
        count: v.count,
        size: v.size,
      })),
    };
  }
}
