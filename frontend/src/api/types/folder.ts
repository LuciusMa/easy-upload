export interface FolderTreeNode {
  id: number;
  name: string;
  remote_path: string;
  image_count: number;
  children: FolderTreeNode[];
}
