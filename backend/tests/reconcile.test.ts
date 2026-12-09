import { describe, expect, it } from 'vitest';
import type { ImageRecord, VariantDetail } from '../src/domain/entities.js';
import type { ListObjectResult } from '../src/domain/IImageProvider.js';
import {
  classifyLegacyKey,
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
    expect(missing.map((i) => i.key)).toEqual(['dir/_derived/a.png.webp']);
  });

  it('派生目录下无父记录的对象报孤儿', () => {
    const result = diffScope([], [obj('dir/_derived/x.png.webp')], 'dir');
    expect(result.items[0]?.kind).toBe('orphan');
  });

  it('派生目录外的未知对象报外来原图', () => {
    const result = diffScope([], [obj('dir/external.png')], 'dir');
    expect(result.items[0]?.kind).toBe('foreign_original');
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
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      kind: 'size_mismatch',
      key: 'dir/_derived/a.png.webp',
      size: 999,
      expectedSize: 20,
    });
  });

  it('原图远端缺失也会报缺失', () => {
    const result = diffScope([makeAsset()], [], 'dir');
    expect(result.items.some((i) => i.kind === 'missing' && i.key === 'dir/a.png')).toBe(true);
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
