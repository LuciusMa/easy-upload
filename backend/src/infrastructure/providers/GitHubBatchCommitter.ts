import type { Octokit } from '@octokit/rest';
import type { GitHubSettings } from '../../domain/entities.js';
import type { UploadParams } from '../../domain/IImageProvider.js';
import { ErrorCode, ProviderError } from '../../shared/errors.js';

/** 批量提交依赖的图床能力，由 GitHubProvider 提供 */
export interface GitHubCommitDeps {
  getClient(): Octokit;
  getConfig(): GitHubSettings;
  throttle(): Promise<void>;
  isRetryable(e: unknown): boolean;
  retryDelay(e: unknown, attempt: number): number;
  wrapError(code: ErrorCode, message: string, e: unknown): ProviderError;
}

/**
 * GitHub 批量提交器：先用 Git Data API 创建 blob，再把这一批文件合并成一次 commit。
 * 同一张图的原图与 4 个变体只产生 1 次提交，显著降低分支冲突与限流概率。
 */
export class GitHubBatchCommitter {
  /** 串行化提交，避免同一进程内的并发提交互相顶掉分支头 */
  private commitChain: Promise<void> = Promise.resolve();

  constructor(private readonly deps: GitHubCommitDeps) {}

  /** 创建全部 blob 并合并为一次提交 */
  async commit(params: UploadParams[]): Promise<void> {
    if (params.length === 0) return;

    const blobShas: string[] = [];
    for (const item of params) {
      blobShas.push(await this.createBlob(item));
    }

    await this.withCommitLock(() => this.commitBatch(params, blobShas));
  }

  /** 创建单个 blob，遇到限流或临时错误时退避重试 */
  private async createBlob(params: UploadParams): Promise<string> {
    const cfg = this.deps.getConfig();
    const client = this.deps.getClient();
    const maxAttempts = 5;

    for (let attempt = 1; ; attempt++) {
      try {
        await this.deps.throttle();
        const { data } = await client.git.createBlob({
          owner: cfg.owner,
          repo: cfg.repo,
          content: params.file.toString('base64'),
          encoding: 'base64',
        });
        return data.sha;
      } catch (e) {
        if (attempt < maxAttempts && this.deps.isRetryable(e)) {
          await new Promise((r) => setTimeout(r, this.deps.retryDelay(e, attempt)));
          continue;
        }
        throw this.deps.wrapError(ErrorCode.PROVIDER_UPLOAD_FAILED, 'GitHub 创建文件失败', e);
      }
    }
  }

  /** 提交一批 blob；遇到分支头被其他提交顶掉时重新读取并重试 */
  private async commitBatch(params: UploadParams[], blobShas: string[]): Promise<void> {
    const cfg = this.deps.getConfig();
    const client = this.deps.getClient();
    const maxAttempts = 5;

    for (let attempt = 1; ; attempt++) {
      try {
        await this.deps.throttle();
        const ref = await client.git.getRef({
          owner: cfg.owner,
          repo: cfg.repo,
          ref: `heads/${cfg.branch}`,
        });
        const headSha = ref.data.object.sha;

        await this.deps.throttle();
        const headCommit = await client.git.getCommit({
          owner: cfg.owner,
          repo: cfg.repo,
          commit_sha: headSha,
        });

        await this.deps.throttle();
        const tree = await client.git.createTree({
          owner: cfg.owner,
          repo: cfg.repo,
          base_tree: headCommit.data.tree.sha,
          tree: params.map((item, index) => ({
            path: item.remoteKey,
            mode: '100644' as const,
            type: 'blob' as const,
            sha: blobShas[index]!,
          })),
        });

        await this.deps.throttle();
        const commit = await client.git.createCommit({
          owner: cfg.owner,
          repo: cfg.repo,
          message:
            params.length === 1
              ? `chore(upload): ${params[0]!.remoteKey}`
              : `chore(upload): ${params.length} 个文件`,
          tree: tree.data.sha,
          parents: [headSha],
        });

        await this.deps.throttle();
        await client.git.updateRef({
          owner: cfg.owner,
          repo: cfg.repo,
          ref: `heads/${cfg.branch}`,
          sha: commit.data.sha,
          force: false,
        });
        return;
      } catch (e) {
        const status = (e as { status?: number }).status;
        // 409/422：分支头已变化；其余按限流/临时错误判断
        const retryable = status === 409 || status === 422 || this.deps.isRetryable(e);
        if (retryable && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, this.deps.retryDelay(e, attempt)));
          continue;
        }
        throw this.deps.wrapError(ErrorCode.PROVIDER_UPLOAD_FAILED, 'GitHub 提交失败', e);
      }
    }
  }

  private async withCommitLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.commitChain;
    let release!: () => void;
    this.commitChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
