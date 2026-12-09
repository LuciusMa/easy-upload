import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { BaseProvider } from './BaseProvider.js';
import type { R2Credentials, R2Settings } from '../../domain/entities.js';
import type {
  ListObjectResult,
  ListObjectsResult,
  UploadParams,
  UploadResult,
} from '../../domain/IImageProvider.js';
import { ErrorCode, ProviderError } from '../../shared/errors.js';

const MULTIPART_THRESHOLD = 5 * 1024 * 1024; // 5MB
// 图床资源内容按文件名（含内容哈希）寻址，可安全强缓存一年
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * Cloudflare R2 Provider（S3 兼容 API）。
 */
export class CloudflareR2Provider extends BaseProvider {
  readonly providerType = 'cloudflare_r2';
  private s3: S3Client | null = null;

  private client(): S3Client {
    if (!this.s3) {
      const creds = this.credentials<R2Credentials>();
      this.s3 = new S3Client({
        region: 'auto',
        endpoint: `https://${creds.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: creds.accessKeyId,
          secretAccessKey: creds.secretAccessKey,
        },
      });
    }
    return this.s3;
  }

  private cfg(): R2Settings {
    return this.settings<R2Settings>();
  }

  async upload(params: UploadParams): Promise<UploadResult> {
    const cfg = this.cfg();
    const client = this.client();
    try {
      if (params.file.byteLength > MULTIPART_THRESHOLD) {
        const upload = new Upload({
          client,
          params: {
            Bucket: cfg.bucket,
            Key: params.remoteKey,
            Body: params.file,
            ContentType: params.contentType,
            CacheControl: CACHE_CONTROL,
          },
        });
        await upload.done();
      } else {
        await client.send(
          new PutObjectCommand({
            Bucket: cfg.bucket,
            Key: params.remoteKey,
            Body: params.file,
            ContentType: params.contentType,
            CacheControl: CACHE_CONTROL,
          }),
        );
      }
      return { remoteKey: params.remoteKey, size: params.file.byteLength, uploadedAt: new Date() };
    } catch (e) {
      throw new ProviderError(
        ErrorCode.PROVIDER_UPLOAD_FAILED,
        `R2 上传失败: ${(e as Error).message}`,
        e,
      );
    }
  }

  async delete(remoteKey: string): Promise<void> {
    const cfg = this.cfg();
    try {
      await this.client().send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: remoteKey }));
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name === 'NoSuchKey' || name === 'NotFound') return;
      throw new ProviderError(
        ErrorCode.PROVIDER_DELETE_FAILED,
        `R2 删除失败: ${(e as Error).message}`,
        e,
      );
    }
  }

  async listObjects(prefix?: string): Promise<ListObjectsResult> {
    const cfg = this.cfg();
    const client = this.client();
    const base = prefix ?? cfg.remoteDir ?? undefined;
    const results: ListObjectResult[] = [];
    let continuationToken: string | undefined;

    try {
      do {
        const resp = await client.send(
          new ListObjectsV2Command({
            Bucket: cfg.bucket,
            Prefix: base,
            ContinuationToken: continuationToken,
            MaxKeys: 1000,
          }),
        );
        for (const obj of resp.Contents ?? []) {
          if (!obj.Key) continue;
          results.push({
            remoteKey: obj.Key,
            size: obj.Size ?? 0,
            lastModified: obj.LastModified ?? new Date(0),
          });
        }
        continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
      } while (continuationToken);
      return { objects: results };
    } catch (e) {
      throw new ProviderError(
        ErrorCode.PROVIDER_LIST_FAILED,
        `R2 列出文件失败: ${(e as Error).message}`,
        e,
      );
    }
  }

  getOriginalURL(remoteKey: string): string {
    const cfg = this.cfg();
    const encoded = remoteKey.split('/').map(encodeURIComponent).join('/');
    if (cfg.customDomain) {
      return `https://${this.normalizeDomain(cfg.customDomain)}/${encoded}`;
    }
    return `https://${cfg.bucket}.${this.credentials<R2Credentials>().accountId}.r2.cloudflarestorage.com/${encoded}`;
  }

  getPreviewURL(remoteKey: string): string {
    return this.getOriginalURL(remoteKey);
  }

  async validateConfig(): Promise<boolean> {
    await this.client().send(new HeadBucketCommand({ Bucket: this.cfg().bucket }));
    return true;
  }
}
