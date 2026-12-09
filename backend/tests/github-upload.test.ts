import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubProvider } from '../src/infrastructure/providers/GitHubProvider.js';
import type { ProviderConfigRecord } from '../src/domain/entities.js';

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function htmlResponse(status: number, html: string): Response {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html' },
  });
}

function makeProvider(): GitHubProvider {
  const record: ProviderConfigRecord = {
    id: 1,
    provider_type: 'github',
    name: 'test',
    credentials_encrypted: 'unused',
    settings_json: JSON.stringify({
      owner: 'lucius',
      repo: 'image-bed',
      branch: 'main',
      cdnType: 'jsdelivr',
    }),
    is_active: 1,
    created_at: '2026-01-01 00:00:00',
    updated_at: '2026-01-01 00:00:00',
  };
  return new GitHubProvider(record, () => JSON.stringify({ token: 'ghp_test' }));
}

interface GitDataBehavior {
  /** 前 N 次 updateRef 返回 422，模拟分支头被其他提交顶掉 */
  conflictUpdateRefTimes?: number;
  blobStatus?: number;
  blobHeaders?: Record<string, string>;
  /** 前 N 次 blob 创建返回 GitHub 的 "Whoa there" 反滥用页 */
  whoaTimes?: number;
}

/** 用 fetch stub 模拟 GitHub Git Data API */
function mockGitData(behavior: GitDataBehavior = {}) {
  let blobSeq = 0;
  let refSeq = 0;
  let commitSeq = 0;
  let updateCalls = 0;
  let conflictRemaining = behavior.conflictUpdateRefTimes ?? 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    // generate script 里的 ref 会被编码成 heads%2Fmain，先解码再匹配
    const path = decodeURIComponent(new URL(url).pathname);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (path.endsWith('/git/blobs') && method === 'POST') {
      if (behavior.whoaTimes && behavior.whoaTimes > 0) {
        behavior.whoaTimes -= 1;
        return htmlResponse(
          400,
          '<!DOCTYPE html><html><head><title>Bad request · GitHub</title></head><body><h1>Whoa there!</h1></body></html>',
        );
      }
      if (behavior.blobStatus) {
        return jsonResponse(
          behavior.blobStatus,
          { message: 'blob failed' },
          behavior.blobHeaders,
        );
      }
      blobSeq += 1;
      return jsonResponse(201, { sha: `blob-${blobSeq}` });
    }
    if (path.includes('/git/ref/heads/')) {
      refSeq += 1;
      return jsonResponse(200, { object: { sha: `head-${refSeq}` } });
    }
    if (path.includes('/git/commits/head-')) {
      return jsonResponse(200, { tree: { sha: `base-tree-${refSeq}` } });
    }
    if (path.endsWith('/git/trees') && method === 'POST') {
      return jsonResponse(201, { sha: 'new-tree' });
    }
    if (path.endsWith('/git/commits') && method === 'POST') {
      commitSeq += 1;
      return jsonResponse(201, { sha: `commit-${commitSeq}` });
    }
    if (path.includes('/git/refs/heads/') && method === 'PATCH') {
      updateCalls += 1;
      if (conflictRemaining > 0) {
        conflictRemaining -= 1;
        return jsonResponse(422, { message: 'Update is not a fast forward' });
      }
      return jsonResponse(200, { object: { sha: 'ok' } });
    }
    return jsonResponse(404, { message: `Not Found: ${method} ${path}` });
  });

  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    counts: () => ({ blobs: blobSeq, commits: commitSeq, updates: updateCalls, refs: refSeq }),
  };
}

function objects(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    file: Buffer.from(`file-${i}`),
    remoteKey: `easyupload/img-${i}.png`,
    contentType: 'image/png',
  }));
}

describe('GitHubProvider 批量提交', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('同一张图的原图与变体只产生一次 commit', async () => {
    const mock = mockGitData();
    const provider = makeProvider();

    const results = await provider.uploadMany(objects(5));

    expect(results.every((r) => r.ok)).toBe(true);
    const counts = mock.counts();
    expect(counts.blobs).toBe(5);
    expect(counts.commits).toBe(1);
    expect(counts.updates).toBe(1);
  });

  it('分支头被顶掉时自动重试并成功', async () => {
    const mock = mockGitData({ conflictUpdateRefTimes: 1 });
    const provider = makeProvider();

    const results = await provider.uploadMany(objects(2));

    expect(results.every((r) => r.ok)).toBe(true);
    const counts = mock.counts();
    expect(counts.updates).toBe(2); // 首次 422，重试成功
    expect(counts.commits).toBe(2);
  });

  it('单个对象上传同样走一次 commit', async () => {
    const mock = mockGitData();
    const provider = makeProvider();

    const result = await provider.upload(objects(1)[0]!);

    expect(result.remoteKey).toBe('easyupload/img-0.png');
    expect(mock.counts().commits).toBe(1);
  });

  it('遇到 Whoa there 反滥用页时自动重试', async () => {
    const mock = mockGitData({ whoaTimes: 1 });
    const provider = makeProvider();

    const results = await provider.uploadMany(objects(2));

    expect(results.every((r) => r.ok)).toBe(true);
    expect(mock.counts().blobs).toBe(2);
    expect(mock.counts().commits).toBe(1);
  });

  it('blob 创建持续限流时返回整批失败', async () => {
    mockGitData({ blobStatus: 429, blobHeaders: { 'retry-after': '0' } });
    const provider = makeProvider();

    const results = await provider.uploadMany(objects(3));

    expect(results).toHaveLength(3);
    expect(results.every((r) => !r.ok)).toBe(true);
    expect(results[0]!.error).toContain('限流');
  });
});
