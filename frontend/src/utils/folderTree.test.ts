import { describe, expect, it } from 'vitest';
import type { FolderTreeNode } from '@/api/types';
import { countSubtreeImages, sumFolderImages } from './folderTree';

function node(
  remote_path: string,
  image_count: number,
  children: FolderTreeNode[] = [],
): FolderTreeNode {
  return { id: remote_path.length, name: remote_path, remote_path, image_count, children };
}

describe('folderTree', () => {
  const tree = [
    node('album', 1, [node('album/2023', 3, [node('album/2023/winter', 2)])]),
    node('blog', 4),
  ];

  it('sumFolderImages 递归累加自身与后代', () => {
    expect(sumFolderImages(tree[0]!)).toBe(6);
    expect(sumFolderImages(tree[1]!)).toBe(4);
  });

  it('countSubtreeImages 按路径定位并统计', () => {
    expect(countSubtreeImages(tree, 'album')).toBe(6);
    expect(countSubtreeImages(tree, 'album/2023')).toBe(5);
    expect(countSubtreeImages(tree, 'blog')).toBe(4);
  });

  it('路径不存在时返回 0', () => {
    expect(countSubtreeImages(tree, 'missing')).toBe(0);
  });
});
