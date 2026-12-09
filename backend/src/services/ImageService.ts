import type { ImageRecord } from '../domain/entities.js';
import type { ImageFilter, IRepository } from '../domain/IRepository.js';
import { NotFoundError } from '../shared/errors.js';

export interface ImageListResult {
  items: ImageRecord[];
  total: number;
}

/**
 * 图片查询服务。
 * 派生文件修复等写操作见 ImageRepairService。
 */
export class ImageService {
  constructor(private readonly repo: IRepository) {}

  async list(filter: ImageFilter): Promise<ImageListResult> {
    const [items, total] = await Promise.all([
      this.repo.image.findAll(filter),
      this.repo.image.count(filter),
    ]);
    return { items, total };
  }

  async getById(id: number): Promise<ImageRecord> {
    const img = await this.repo.image.findById(id);
    if (!img) throw new NotFoundError('图片', id);
    return img;
  }
}
