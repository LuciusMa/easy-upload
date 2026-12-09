/**
 * 图床提供者抽象接口。新增图床只需实现本接口并注册到 ProviderFactory。
 */

export interface UploadParams {
  /** 文件内容 */
  file: Buffer;
  /** 远程存储路径（已含目录与文件名） */
  remoteKey: string;
  /** MIME 类型 */
  contentType: string;
}

export interface UploadResult {
  remoteKey: string;
  size: number;
  uploadedAt: Date;
}

/** 批量上传中单个对象的结果 */
export interface BatchUploadResult {
  remoteKey: string;
  ok: boolean;
  result?: UploadResult;
  error?: string;
}

export interface ListObjectResult {
  remoteKey: string;
  size: number;
  lastModified: Date;
}

export interface ListObjectsResult {
  objects: ListObjectResult[];
  /**
   * true 表示远程返回的是不完整列表（例如 GitHub Tree API 因对象过多被截断）。
   * 调用方不得据此判定「远程缺失」，否则会误删本地索引。
   */
  incomplete?: boolean;
}

export interface IImageProvider {
  readonly providerType: string;

  /** 上传文件，remoteKey 冲突行为由调用方在命名阶段处理（overwrite 时覆盖） */
  upload(params: UploadParams): Promise<UploadResult>;

  /**
   * 批量上传。
   * GitHub 等按「提交」计费的图床可把同一张图的原图与变体合并成一次提交，
   * 避免并发提交互相顶掉分支头；未实现的图床由调用方退化为逐个 upload。
   */
  uploadMany?(params: UploadParams[]): Promise<BatchUploadResult[]>;

  /** 删除远程文件（不存在时视为成功） */
  delete(remoteKey: string): Promise<void>;

  /** 列出远程全部对象（预览图 key 也包含，调用方自行过滤） */
  listObjects(prefix?: string): Promise<ListObjectsResult>;

  /** 原图访问 URL */
  getOriginalURL(remoteKey: string): string;

  /** 预览图访问 URL */
  getPreviewURL(remoteKey: string): string;

  /** 验证配置连通性 */
  validateConfig(): Promise<boolean>;
}
