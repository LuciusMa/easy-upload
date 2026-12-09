import type { FolderTreeNode } from '@/api/types';

/** 文件夹自身与全部后代文件夹的图片数之和 */
export function sumFolderImages(node: FolderTreeNode): number {
  return node.image_count + node.children.reduce((sum, child) => sum + sumFolderImages(child), 0);
}

/** 在文件夹树中按 remote_path 查找节点并统计其子树图片总数 */
export function countSubtreeImages(nodes: FolderTreeNode[], remotePath: string): number {
  for (const node of nodes) {
    if (node.remote_path === remotePath) return sumFolderImages(node);
    const found = countSubtreeImages(node.children, remotePath);
    if (found > 0) return found;
  }
  return 0;
}
