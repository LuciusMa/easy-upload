import type { IRepository } from '../domain/IRepository.js';
import type { DeletionFileType, DeletionResidualRecord } from '../domain/entities.js';
import { collectDeleteTargets } from '../domain/deletion.js';
import type { ProviderService } from './ProviderService.js';
import { AppError, ErrorCode, NotFoundError } from '../shared/errors.js';
import type { Logger } from '../shared/logger.js';

export interface DeleteImageResult {
  deleted: true;
  deletedFiles: number;
  residuals: DeletionResidualRecord[];
}

/**
 * 单张图片删除。
 *
 * 删除的定义：物理删除当前图床上的原图、原图变体、预览图、预览变体，
 * 然后移除本地索引。删不掉的文件单独记录为 residual，供用户集中重试。
 * 文件夹级删除见 FolderDeletionService。
 */
export class DeletionService {
  constructor(
    private readonly repo: IRepository,
    private readonly providerService: ProviderService,
    private readonly logger: Logger,
  ) {}

  async remove(id: number): Promise<DeleteImageResult> {
    const img = await this.repo.image.findById(id);
    if (!img) throw new NotFoundError('图片', id);

    const record = await this.providerService.getRecord(img.provider_config_id);
    const provider = this.providerService.instantiate(record);
    const targets = collectDeleteTargets(img);
    const [original, ...rest] = targets;

    // 原图先删；原图失败则中止，图片记录和其余文件保持原样
    try {
      await provider.delete(original!.remoteKey);
    } catch (e) {
      throw new AppError(
        ErrorCode.PROVIDER_DELETE_FAILED,
        `原图删除失败，图片未删除: ${(e as Error).message}`,
        502,
      );
    }

    const failures: { remoteKey: string; fileType: DeletionFileType; error: string }[] = [];
    for (const target of rest) {
      if (target.fileType === 'original') continue;
      try {
        await provider.delete(target.remoteKey);
      } catch (e) {
        failures.push({
          remoteKey: target.remoteKey,
          fileType: target.fileType,
          error: (e as Error).message,
        });
      }
    }

    await this.repo.image.purge(id);
    if (img.folder_id !== null) {
      await this.repo.folder.updateImageCount(img.folder_id, -1);
    }

    const residuals: DeletionResidualRecord[] = [];
    for (const failure of failures) {
      residuals.push(
        await this.repo.deletionResidual.upsert({
          provider_config_id: img.provider_config_id,
          image_id: img.id,
          original_name: img.original_name,
          original_remote_key: img.remote_key,
          remote_key: failure.remoteKey,
          file_type: failure.fileType,
          error_message: failure.error,
        }),
      );
    }

    if (residuals.length > 0) {
      this.logger.warn('图片已删除，但存在残留文件', {
        imageId: id,
        residualCount: residuals.length,
      });
    }

    return {
      deleted: true,
      deletedFiles: targets.length - failures.length,
      residuals,
    };
  }
}
