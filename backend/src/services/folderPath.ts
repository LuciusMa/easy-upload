import type { IRepository } from '../domain/IRepository.js';

/**
 * 确保 folder_path 对应的文件夹链存在，返回最后一级 folder id。
 * 上传与同步都需要把远程目录结构映射到本地文件夹索引。
 */
export async function ensureFolderChain(
  repo: IRepository,
  providerConfigId: number,
  folderPath: string,
): Promise<number | null> {
  if (!folderPath) return null;
  const segments = folderPath.split('/').filter(Boolean);
  let parentId: number | null = null;
  let currentPath = '';
  for (const seg of segments) {
    currentPath = currentPath ? `${currentPath}/${seg}` : seg;
    const folder = await repo.folder.upsertByPath({
      provider_config_id: providerConfigId,
      parent_id: parentId,
      name: seg,
      remote_path: currentPath,
    });
    parentId = folder.id;
  }
  return parentId;
}
