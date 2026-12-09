import { Octokit } from '@octokit/rest';
import { BaseProvider } from './BaseProvider.js';
import { GitHubBatchCommitter } from './GitHubBatchCommitter.js';
import type { GitHubCredentials, GitHubSettings } from '../../domain/entities.js';
import type {
  BatchUploadResult,
  ListObjectsResult,
  UploadParams,
  UploadResult,
} from '../../domain/IImageProvider.js';
import { ErrorCode, ProviderError } from '../../shared/errors.js';

/**
 * GitHub 图床 Provider。
 * - 上传走 Contents API（已存在文件需先取 sha 再覆盖）
 * - 批量请求 200ms 节流
 * - URL 生成支持 raw / jsDelivr / 自定义域名
 */
export class GitHubProvider extends BaseProvider {
  readonly providerType = 'github';
  private octokit: Octokit | null = null;
  private lastRequestAt = 0;
  private readonly batchCommitter = new GitHubBatchCommitter({
    getClient: () => this.client(),
    getConfig: () => this.cfg(),
    throttle: () => this.throttle(),
    isRetryable: (e) => this.isRetryable(e),
    retryDelay: (e, attempt) => this.retryDelay(e, attempt),
    wrapError: (code, message, e) => this.wrapError(code, message, e),
  });

  private client(): Octokit {
    if (!this.octokit) {
      const { token } = this.credentials<GitHubCredentials>();
      this.octokit = new Octokit({ auth: token });
    }
    return this.octokit;
  }

  private cfg(): GitHubSettings {
    const s = this.settings<GitHubSettings>();
    return { ...s, branch: s.branch || 'main', cdnType: s.cdnType || 'jsdelivr' };
  }

  /** 简单节流：两次 API 调用至少间隔 200ms */
  private async throttle(): Promise<void> {
    const now = Date.now();
    const wait = 200 - (now - this.lastRequestAt);
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    this.lastRequestAt = Date.now();
  }

  async upload(params: UploadParams): Promise<UploadResult> {
    const [result] = await this.uploadMany([params]);
    if (!result?.ok || !result.result) {
      throw new ProviderError(
        ErrorCode.PROVIDER_UPLOAD_FAILED,
        result?.error ?? `GitHub 上传失败: ${params.remoteKey}`,
      );
    }
    return result.result;
  }

  /**
   * 批量上传：先用 Git Data API 创建 blob，再把这一批文件合并成一次 commit。
   * 同一张图的原图与 4 个变体只产生 1 次提交，显著降低分支冲突与限流概率。
   */
  async uploadMany(params: UploadParams[]): Promise<BatchUploadResult[]> {
    if (params.length === 0) return [];

    try {
      await this.batchCommitter.commit(params);

      const uploadedAt = new Date();
      return params.map((item) => ({
        remoteKey: item.remoteKey,
        ok: true,
        result: { remoteKey: item.remoteKey, size: item.file.byteLength, uploadedAt },
      }));
    } catch (e) {
      const error =
        e instanceof ProviderError
          ? e
          : this.wrapError(ErrorCode.PROVIDER_UPLOAD_FAILED, 'GitHub 上传失败', e);
      return params.map((item) => ({ remoteKey: item.remoteKey, ok: false, error: error.message }));
    }
  }

  /** 判断是否为限流或临时错误（含 GitHub 的 "Whoa there" 反滥用页） */
  private isRetryable(e: unknown): boolean {
    const err = e as { status?: number; message?: string; response?: { data?: unknown } };
    const status = err.status;
    if (status === 403 || status === 429 || (typeof status === 'number' && status >= 500)) {
      return true;
    }
    if (status === 400) {
      const data = err.response?.data;
      const text = typeof data === 'string' ? data : JSON.stringify(data ?? '');
      return /whoa there/i.test(text) || /whoa there/i.test(err.message ?? '');
    }
    return false;
  }

  /** 优先遵守 Retry-After，否则指数退避并加随机抖动 */
  private retryDelay(e: unknown, attempt: number): number {
    const headers = (e as { response?: { headers?: Record<string, string> } }).response?.headers;
    const retryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 60_000);
      const at = Date.parse(retryAfter);
      if (!Number.isNaN(at)) return Math.min(Math.max(at - Date.now(), 0), 60_000);
    }
    const base = Math.min(1000 * 2 ** (attempt - 1), 8000);
    return base + Math.floor(Math.random() * 500);
  }

  async delete(remoteKey: string): Promise<void> {
    const cfg = this.cfg();
    const client = this.client();

    await this.throttle();
    let sha: string;
    try {
      const existing = await client.repos.getContent({
        owner: cfg.owner,
        repo: cfg.repo,
        path: remoteKey,
        ref: cfg.branch,
      });
      if (Array.isArray(existing.data) || existing.data.type !== 'file') return;
      sha = existing.data.sha;
    } catch (e) {
      if ((e as { status?: number }).status === 404) return; // 不存在视为删除成功
      throw this.wrapError(ErrorCode.PROVIDER_DELETE_FAILED, '查询远程文件失败', e);
    }

    await this.throttle();
    try {
      await client.repos.deleteFile({
        owner: cfg.owner,
        repo: cfg.repo,
        path: remoteKey,
        branch: cfg.branch,
        message: `chore(delete): ${remoteKey}`,
        sha,
      });
    } catch (e) {
      throw this.wrapError(ErrorCode.PROVIDER_DELETE_FAILED, 'GitHub 删除失败', e);
    }
  }

  async listObjects(prefix?: string): Promise<ListObjectsResult> {
    const cfg = this.cfg();
    const client = this.client();

    await this.throttle();
    try {
      // 用 Git Trees API 一次拉全量（recursive），避免逐目录请求触发限流
      const branch = await client.repos.getBranch({
        owner: cfg.owner,
        repo: cfg.repo,
        branch: cfg.branch,
      });
      const treeSha = branch.data.commit.commit.tree.sha;

      await this.throttle();
      const tree = await client.git.getTree({
        owner: cfg.owner,
        repo: cfg.repo,
        tree_sha: treeSha,
        recursive: '1',
      });

      const base = prefix ?? cfg.remoteDir ?? '';
      const objects = tree.data.tree
        .filter((item) => item.type === 'blob' && item.path && (!base || item.path.startsWith(base)))
        .map((item) => ({
          remoteKey: item.path!,
          size: item.size ?? 0,
          lastModified: new Date(0), // Tree API 不提供修改时间
        }));
      // Git Trees API 超过对象上限时返回 truncated=true，此时列表不完整，不能据此判定删除
      return { objects, incomplete: tree.data.truncated === true };
    } catch (e) {
      throw this.wrapError(ErrorCode.PROVIDER_LIST_FAILED, 'GitHub 列出文件失败', e);
    }
  }

  getOriginalURL(remoteKey: string): string {
    const cfg = this.cfg();
    const encoded = remoteKey.split('/').map(encodeURIComponent).join('/');
    switch (cfg.cdnType) {
      case 'jsdelivr':
        return `https://cdn.jsdelivr.net/gh/${cfg.owner}/${cfg.repo}@${cfg.branch}/${encoded}`;
      case 'custom':
        return `https://${this.normalizeDomain(cfg.customDomain!)}/${encoded}`;
      case 'raw':
      default:
        return `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${cfg.branch}/${encoded}`;
    }
  }

  getPreviewURL(remoteKey: string): string {
    return this.getOriginalURL(remoteKey);
  }

  async validateConfig(): Promise<boolean> {
    const cfg = this.cfg();
    const client = this.client();

    await this.throttle();
    let repo: { size?: number; permissions?: { push?: boolean } };
    try {
      repo = (await client.repos.get({ owner: cfg.owner, repo: cfg.repo })).data;
    } catch (e) {
      throw this.testError(e, cfg);
    }

    // 空仓库没有默认分支，Contents API 无法写入
    if (repo.size === 0) {
      throw new ProviderError(
        ErrorCode.PROVIDER_TEST_FAILED,
        '仓库还是空的，请先在仓库中创建一次提交（例如 README）',
      );
    }

    await this.throttle();
    try {
      await client.repos.getBranch({ owner: cfg.owner, repo: cfg.repo, branch: cfg.branch });
    } catch (e) {
      if ((e as { status?: number }).status === 404) {
        throw new ProviderError(
          ErrorCode.PROVIDER_TEST_FAILED,
          `分支「${cfg.branch}」不存在，请检查分支名`,
          e,
        );
      }
      throw this.testError(e, cfg);
    }

    if (repo.permissions?.push === false) {
      throw new ProviderError(
        ErrorCode.PROVIDER_TEST_FAILED,
        'Token 没有写入权限，请确认已勾选 repo（或 Contents 读写）权限',
      );
    }

    return true;
  }

  /** 把 GitHub 的状态码翻译成用户能看懂的提示 */
  private testError(e: unknown, cfg: GitHubSettings): ProviderError {
    const err = e as { status?: number; message?: string };
    switch (err.status) {
      case 401:
        return new ProviderError(
          ErrorCode.PROVIDER_TEST_FAILED,
          'Token 无效或已过期，请重新生成',
          e,
        );
      case 403:
        return new ProviderError(
          ErrorCode.PROVIDER_TEST_FAILED,
          'Token 权限不足或触发 GitHub 限流，请确认已勾选 repo 权限',
          e,
        );
      case 404:
        return new ProviderError(
          ErrorCode.PROVIDER_TEST_FAILED,
          `仓库「${cfg.owner}/${cfg.repo}」不存在，请检查所有者、仓库名与 Token 权限`,
          e,
        );
      default:
        return new ProviderError(
          ErrorCode.PROVIDER_TEST_FAILED,
          `无法连接 GitHub：${err.message ?? '未知错误'}`,
          e,
        );
    }
  }

  private wrapError(code: ErrorCode, message: string, e: unknown): ProviderError {
    const err = e as { status?: number; message?: string };
    const status = err.status;
    if (status === 403 || status === 429) {
      return new ProviderError(ErrorCode.PROVIDER_RATE_LIMITED, 'GitHub API 限流，请稍后重试', e);
    }
    const detail = err.message ?? '未知错误';
    const friendly = /<html|<!DOCTYPE|whoa there/i.test(detail)
      ? 'GitHub 拒绝请求（可能触发限流），请稍后重试'
      : detail;
    return new ProviderError(code, `${message}: ${friendly}`, e);
  }
}
