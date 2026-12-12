import { describe, expect, it } from 'vitest';
import type { ImageRecord, VariantDetail } from '../src/domain/entities.js';
import type { ListObjectResult } from '../src/domain/IImageProvider.js';
import {
  classifyLegacyKey,
  DIFF_KINDS,
  diffScope,
  emptyCounts,
  topLevelOf,
} from '../src/domain/reconcile.js';

function makeAsset(overrides: Partial<ImageRecord> = {}): ImageRecord {
  return {
    id: 1,
    provider_config_id: 1,
    folder_id: null,
    original_name: 'a.png',
    remote_key: 'dir/a.png',
    preview_remote_key: 'dir/_derived/a.png.preview.webp',
    original_url: 'https://cdn.example.com/dir/a.png',
    preview_url: 'https://cdn.example.com/dir/_derived/a.png.preview.webp',
    original_size: 100,
    preview_size: 10,
    content_type: 'image/png',
    width: 64,
    height: 64,
    folder_path: 'dir',
    content_hash: null,
    tags: null,
    uploaded_at: '2026-12-09 00:00:00',
    last_synced_at: null,
    variants_generated: 0,
    created_at: '2026-12-09 00:00:00',
    updated_at: '2026-12-09 00:00:00',
    ...overrides,
  };
}

function obj(key: string, size = 10): ListObjectResult {
  return { remoteKey: key, size, lastModified: new Date(0) };
}

const doneDetails: VariantDetail[] = [
  { role: 'original', format: 'webp', key: 'dir/_derived/a.png.webp', status: 'done', bytes: 20 },
  { role: 'original', format: 'avif', key: 'dir/_derived/a.png.avif', status: 'skipped', reason: 'x' },
  { role: 'preview', format: 'webp', key: 'dir/_derived/a.png.preview.webp', status: 'done', bytes: 10 },
  { role: 'preview', format: 'avif', key: 'dir/_derived/a.png.preview.avif', status: 'failed', reason: 'y' },
];

describe('对账常量', () => {
  it('差异类型顺序与计数结构是稳定契约', () => {
    expect(DIFF_KINDS).toEqual([
      'missing',
      'size_mismatch',
      'legacy_variant',
      'orphan',
      'foreign_original',
    ]);
    expect(emptyCounts()).toEqual({
      missing: 0,
      orphan: 0,
      foreign_original: 0,
      size_mismatch: 0,
      legacy_variant: 0,
    });
  });
});

describe('diffScope', () => {
  it('完全一致时没有差异', () => {
    const asset = makeAsset({
      variants_generated: 2,
      variant_details: JSON.stringify(doneDetails),
    });
    const result = diffScope(
      [asset],
      [
        obj('dir/a.png', 100),
        obj('dir/_derived/a.png.webp', 20),
        obj('dir/_derived/a.png.preview.webp', 10),
      ],
      'dir',
    );
    expect(result.items).toEqual([]);
    expect(result.counts).toEqual(emptyCounts());
  });

  it('done 的变种远端缺失时报缺失，skipped 不报', () => {
    const asset = makeAsset({
      variants_generated: 2,
      variant_details: JSON.stringify(doneDetails),
    });
    const result = diffScope(
      [asset],
      [obj('dir/a.png', 100), obj('dir/_derived/a.png.preview.webp', 10)],
      'dir',
    );
    const missing = result.items.filter((i) => i.kind === 'missing');
    expect(missing).toEqual([
      {
        kind: 'missing',
        key: 'dir/_derived/a.png.webp',
        assetId: 1,
        originalName: 'a.png',
        note: '变种已标记生成，但远端不存在',
      },
    ]);
  });

  it('派生目录下无父记录的对象报孤儿', () => {
    const result = diffScope([], [obj('dir/_derived/x.png.webp')], 'dir');
    expect(result.items).toEqual([
      {
        kind: 'orphan',
        key: 'dir/_derived/x.png.webp',
        size: 10,
        note: '派生目录下没有对应资产',
      },
    ]);
  });

  it('派生目录外的未知对象报外来原图', () => {
    const result = diffScope([], [obj('dir/external.png')], 'dir');
    expect(result.items).toEqual([
      {
        kind: 'foreign_original',
        key: 'dir/external.png',
        size: 10,
        note: '远端存在但本地无记录',
      },
    ]);
  });

  it('旧数据的同目录变种归为疑似历史派生，而不是外来原图', () => {
    const asset = makeAsset({
      variants_generated: 0,
      variant_details: undefined,
      preview_remote_key: 'dir/_previews/a.webp',
    });
    const result = diffScope(
      [asset],
      [
        obj('dir/a.png', 100),
        obj('dir/a.webp'),
        obj('dir/a.avif'),
        obj('dir/_previews/a.webp'),
        obj('dir/_previews/a.avif'),
      ],
      'dir',
    );
    expect(result.counts.foreign_original).toBe(0);
    expect(result.counts.legacy_variant).toBe(4);
    expect(result.items).toContainEqual({
      kind: 'legacy_variant',
      key: 'dir/a.webp',
      size: 10,
      assetId: 1,
      originalName: 'a.png',
      role: 'original',
      format: 'webp',
      note: '旧命名规则下的派生对象，确认后可纳入明细',
    });
  });

  it('同 key 大小不一致报体积差异', () => {
    const asset = makeAsset({
      variants_generated: 2,
      variant_details: JSON.stringify(doneDetails),
    });
    const result = diffScope(
      [asset],
      [
        obj('dir/a.png', 100),
        obj('dir/_derived/a.png.webp', 999),
        obj('dir/_derived/a.png.preview.webp', 10),
      ],
      'dir',
    );
    expect(result.items).toEqual([
      {
        kind: 'size_mismatch',
        key: 'dir/_derived/a.png.webp',
        size: 999,
        expectedSize: 20,
        assetId: 1,
        originalName: 'a.png',
      },
    ]);
  });

  it('原图远端缺失也会报缺失', () => {
    const result = diffScope([makeAsset()], [], 'dir');
    expect(result.items).toContainEqual({
      kind: 'missing',
      key: 'dir/a.png',
      assetId: 1,
      originalName: 'a.png',
      note: '资产原图或预览在远端不存在',
    });
  });

  it('明细缺少独立预览时把 preview_remote_key 纳入预期对象', () => {
    const asset = makeAsset({
      preview_remote_key: 'dir/custom-preview.webp',
      variant_details: JSON.stringify([doneDetails[0]]),
    });
    const result = diffScope(
      [asset],
      [obj('dir/a.png', 100), obj('dir/_derived/a.png.webp', 20)],
      'dir',
    );

    expect(result.items).toEqual([
      {
        kind: 'missing',
        key: 'dir/custom-preview.webp',
        assetId: 1,
        originalName: 'a.png',
        note: '资产原图或预览在远端不存在',
      },
    ]);
  });

  it('已有预览明细不会被 preview_remote_key 覆盖而丢失体积校验', () => {
    const asset = makeAsset({ variant_details: JSON.stringify(doneDetails) });
    const result = diffScope(
      [asset],
      [
        obj('dir/a.png', 100),
        obj('dir/_derived/a.png.webp', 20),
        obj('dir/_derived/a.png.preview.webp', 999),
      ],
      'dir',
    );

    expect(result.items).toEqual([
      {
        kind: 'size_mismatch',
        key: 'dir/_derived/a.png.preview.webp',
        size: 999,
        expectedSize: 10,
        assetId: 1,
        originalName: 'a.png',
      },
    ]);
  });

  it('忽略空 key 和目录对象，但不误删以斜杠开头的对象 key', () => {
    const result = diffScope([], [obj(''), obj('dir/folder/'), obj('/absolute')], '');

    expect(result.items).toEqual([
      {
        kind: 'foreign_original',
        key: '/absolute',
        size: 10,
        note: '远端存在但本地无记录',
      },
    ]);
  });

  it('五类差异按约定类型顺序及 key 排序并分别计数', () => {
    const detailed = makeAsset({
      preview_remote_key: null,
      variant_details: JSON.stringify([
        doneDetails[0],
        { ...doneDetails[1], status: 'done' as const, bytes: 30 },
      ]),
    });
    const legacy = makeAsset({
      original_name: 'b.png',
      remote_key: 'dir/b.png',
      preview_remote_key: null,
      variant_details: undefined,
    });
    const result = diffScope(
      [detailed, legacy],
      [
        obj('z/external.png'),
        obj('dir/_derived/orphan.webp'),
        obj('dir/b.webp'),
        obj('dir/_derived/a.png.webp', 999),
        obj('dir/a.png', 100),
        obj('dir/b.png', 100),
      ],
      'dir',
    );

    expect(result.items.map(({ kind, key }) => ({ kind, key }))).toEqual([
      { kind: 'missing', key: 'dir/_derived/a.png.avif' },
      { kind: 'size_mismatch', key: 'dir/_derived/a.png.webp' },
      { kind: 'legacy_variant', key: 'dir/b.webp' },
      { kind: 'orphan', key: 'dir/_derived/orphan.webp' },
      { kind: 'foreign_original', key: 'z/external.png' },
    ]);
    expect(result.counts).toEqual({
      missing: 1,
      orphan: 1,
      foreign_original: 1,
      size_mismatch: 1,
      legacy_variant: 1,
    });
  });

  it('同类型差异也按 key 排序，不依赖远端返回顺序', () => {
    const result = diffScope([], [obj('dir/z.png'), obj('dir/a.png')], 'dir');

    expect(result.items.map((item) => item.key)).toEqual(['dir/a.png', 'dir/z.png']);
  });
});

describe('classifyLegacyKey', () => {
  const asset = makeAsset({ preview_remote_key: 'dir/_previews/a.webp' });

  it('识别原图的历史 webp / avif 变种', () => {
    expect(classifyLegacyKey(asset, 'dir/a.webp')).toEqual({
      role: 'original',
      format: 'webp',
    });
    expect(classifyLegacyKey(asset, 'dir/a.avif')).toEqual({
      role: 'original',
      format: 'avif',
    });
  });

  it('识别历史 _previews 目录下的预览与预览变种', () => {
    expect(classifyLegacyKey(asset, 'dir/_previews/a.webp')).toEqual({
      role: 'preview',
      format: 'webp',
    });
    expect(classifyLegacyKey(asset, 'dir/_previews/a.avif')).toEqual({
      role: 'preview',
      format: 'avif',
    });
  });

  it('原图自身的 key 与无关对象不归类', () => {
    expect(classifyLegacyKey(asset, 'dir/a.png')).toBeNull();
    expect(classifyLegacyKey(asset, 'dir/other.webp')).toBeNull();
  });

  it('预览复用原图时不会把原图归类为历史预览', () => {
    const reused = makeAsset({ preview_remote_key: 'dir/a.png' });

    expect(classifyLegacyKey(reused, 'dir/a.png')).toBeNull();
  });

  it('webp 与 avif 原图不会把自身误判为历史派生对象', () => {
    const webp = makeAsset({ remote_key: 'dir/a.webp', preview_remote_key: null });
    expect(classifyLegacyKey(webp, 'dir/a.webp')).toBeNull();
    expect(classifyLegacyKey(webp, 'dir/a.avif')).toEqual({
      role: 'original',
      format: 'avif',
    });

    const avif = makeAsset({ remote_key: 'dir/a.avif', preview_remote_key: null });
    expect(classifyLegacyKey(avif, 'dir/a.webp')).toBeNull();
    expect(classifyLegacyKey(avif, 'dir/a.avif')).toBeNull();
  });

  it('历史命名冲突时保留先进入对账作用域的资产', () => {
    const first = makeAsset({
      id: 1,
      remote_key: 'dir/a.jpg',
      preview_remote_key: null,
      variant_details: undefined,
    });
    const second = makeAsset({
      id: 2,
      original_name: 'a.png',
      remote_key: 'dir/a.png',
      preview_remote_key: null,
      variant_details: undefined,
    });
    const result = diffScope(
      [first, second],
      [obj('dir/a.jpg'), obj('dir/a.png'), obj('dir/a.webp')],
      'dir',
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ kind: 'legacy_variant', assetId: 1 });
  });

  it('gif 不生成 avif 候选，与对账口径一致', () => {
    const gif = makeAsset({
      remote_key: 'dir/a.gif',
      original_name: 'a.gif',
      preview_remote_key: null,
    });
    expect(classifyLegacyKey(gif, 'dir/a.webp')).toEqual({
      role: 'original',
      format: 'webp',
    });
    expect(classifyLegacyKey(gif, 'dir/a.avif')).toBeNull();
  });
});

describe('topLevelOf', () => {
  it('取顶层目录', () => {
    expect(topLevelOf('test2/a.png')).toBe('test2');
  });

  it('根目录对象返回空串', () => {
    expect(topLevelOf('a.png')).toBe('');
  });
});
