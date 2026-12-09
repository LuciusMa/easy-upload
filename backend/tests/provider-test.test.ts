import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestConfig, createTestDb, type TestDb } from './helpers.js';
import { ProviderService } from '../src/services/ProviderService.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface GitHubBehavior {
  repoStatus?: number;
  repoBody?: unknown;
  branchStatus?: number;
  branchBody?: unknown;
}

/** 用 fetch stub 模拟 GitHub REST API，避免真实网络请求 */
function mockGitHub(behavior: GitHubBehavior = {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/branches\//.test(url)) {
        return jsonResponse(
          behavior.branchStatus ?? 200,
          behavior.branchBody ?? { name: 'main', commit: { sha: 'abc' } },
        );
      }
      if (/\/repos\/[^/]+\/[^/]+$/.test(url)) {
        return jsonResponse(
          behavior.repoStatus ?? 200,
          behavior.repoBody ?? { size: 100, permissions: { push: true } },
        );
      }
      return jsonResponse(404, { message: 'Not Found' });
    }),
  );
}

async function createService(): Promise<{ db: TestDb; service: ProviderService; id: number }> {
  const db = await createTestDb();
  const service = new ProviderService(db.repo, createTestConfig());
  const created = await service.create({
    provider_type: 'github',
    name: '测试图床',
    credentials: { token: 'ghp_test_token' },
    settings: { owner: 'lucius', repo: 'image-bed', branch: 'main', cdnType: 'jsdelivr' },
  });
  return { db, service, id: created.id };
}

describe('ProviderService.test - GitHub 配置诊断', () => {
  let db: TestDb | null = null;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (db) {
      await db.conn.close();
      db = null;
    }
  });

  it('配置正确时返回连接成功', async () => {
    mockGitHub();
    const ctx = await createService();
    db = ctx.db;

    const result = await ctx.service.test(ctx.id);

    expect(result).toEqual({ ok: true, message: '连接成功' });
  });

  it('Token 无效时给出明确提示', async () => {
    mockGitHub({ repoStatus: 401, repoBody: { message: 'Bad credentials' } });
    const ctx = await createService();
    db = ctx.db;

    const result = await ctx.service.test(ctx.id);

    expect(result.ok).toBe(false);
    expect(result.message).toBe('Token 无效或已过期，请重新生成');
  });

  it('仓库不存在时提示检查所有者与仓库名', async () => {
    mockGitHub({ repoStatus: 404, repoBody: { message: 'Not Found' } });
    const ctx = await createService();
    db = ctx.db;

    const result = await ctx.service.test(ctx.id);

    expect(result.ok).toBe(false);
    expect(result.message).toContain('仓库「lucius/image-bed」不存在');
  });

  it('分支不存在时提示检查分支名', async () => {
    mockGitHub({ branchStatus: 404, branchBody: { message: 'Not Found' } });
    const ctx = await createService();
    db = ctx.db;

    const result = await ctx.service.test(ctx.id);

    expect(result.ok).toBe(false);
    expect(result.message).toBe('分支「main」不存在，请检查分支名');
  });

  it('Token 无写权限时给出提示', async () => {
    mockGitHub({ repoBody: { size: 100, permissions: { push: false } } });
    const ctx = await createService();
    db = ctx.db;

    const result = await ctx.service.test(ctx.id);

    expect(result.ok).toBe(false);
    expect(result.message).toContain('没有写入权限');
  });

  it('空仓库时提示先创建初始提交', async () => {
    mockGitHub({ repoBody: { size: 0, permissions: { push: true } } });
    const ctx = await createService();
    db = ctx.db;

    const result = await ctx.service.test(ctx.id);

    expect(result.ok).toBe(false);
    expect(result.message).toContain('仓库还是空的');
  });
});
