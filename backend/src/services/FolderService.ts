import type { IRepository } from '../domain/IRepository.js';
import type { FolderRecord } from '../domain/entities.js';

export interface FolderTreeNode {
  id: number;
  name: string;
  remote_path: string;
  image_count: number;
  children: FolderTreeNode[];
}

/**
 * 文件夹服务。
 */
export class FolderService {
  constructor(private readonly repo: IRepository) {}

  async tree(providerConfigId: number): Promise<FolderTreeNode[]> {
    const folders = await this.repo.folder.findByProvider(providerConfigId);
    return this.buildTree(folders);
  }

  async list(providerConfigId: number): Promise<FolderRecord[]> {
    return this.repo.folder.findByProvider(providerConfigId);
  }

  private buildTree(folders: FolderRecord[]): FolderTreeNode[] {
    const byId = new Map<number, FolderTreeNode>();
    const roots: FolderTreeNode[] = [];
    for (const f of folders) {
      byId.set(f.id, {
        id: f.id,
        name: f.name,
        remote_path: f.remote_path,
        image_count: f.image_count,
        children: [],
      });
    }
    for (const f of folders) {
      const node = byId.get(f.id)!;
      if (f.parent_id !== null && byId.has(f.parent_id)) {
        byId.get(f.parent_id)!.children.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }
}
