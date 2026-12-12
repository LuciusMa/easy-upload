import { describe, expect, it } from 'vitest';
import type { ImageRecord } from '@/api/types';
import { parseVariantDetails, previewFallbackUrl, variantEntry } from './variants';

function makeImage(overrides: Partial<ImageRecord> = {}): ImageRecord {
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
    variants_generated: 3,
    created_at: '2026-12-09 00:00:00',
    updated_at: '2026-12-09 00:00:00',
    ...overrides,
  };
}

const details = [
  {
    role: 'original' as const,
    format: 'webp' as const,
    key: 'dir/_derived/a.png.webp',
    url: 'https://cdn.example.com/dir/_derived/a.png.webp',
    status: 'done' as const,
  },
  {
    role: 'original' as const,
    format: 'avif' as const,
    key: 'dir/_derived/a.png.avif',
    url: 'https://cdn.example.com/dir/_derived/a.png.avif',
    status: 'skipped' as const,
    reason: '原图已是 avif',
  },
  {
    role: 'preview' as const,
    format: 'webp' as const,
    key: 'dir/_derived/a.png.preview.webp',
    url: 'https://cdn.example.com/dir/_derived/a.png.preview.webp',
    status: 'done' as const,
  },
  {
    role: 'preview' as const,
    format: 'avif' as const,
    key: 'dir/_derived/a.png.preview.avif',
    url: 'https://cdn.example.com/dir/_derived/a.png.preview.avif',
    status: 'failed' as const,
    reason: 'sharp 失败',
  },
];

describe('parseVariantDetails', () => {
  it('空值与非法 JSON 返回空数组', () => {
    expect(parseVariantDetails(undefined)).toEqual([]);
    expect(parseVariantDetails('[]')).toEqual([]);
    expect(parseVariantDetails('not-json')).toEqual([]);
  });

  it('解析明细数组', () => {
    expect(parseVariantDetails(JSON.stringify(details))).toHaveLength(4);
  });

  it('非数组 JSON 返回空数组', () => {
    expect(parseVariantDetails('{}')).toEqual([]);
    expect(parseVariantDetails('null')).toEqual([]);
  });

  it('过滤字段缺失或类型错误的数组项', () => {
    const valid = details[0];
    const input = JSON.stringify([
      null,
      42,
      {},
      { ...valid, key: 7 },
      { ...valid, role: null },
      { ...valid, format: false },
      valid,
    ]);

    expect(parseVariantDetails(input)).toEqual([valid]);
  });
});

describe('variantEntry', () => {
  it('旧数据按命名规则推导（无明细）', () => {
    const img = makeImage({
      preview_url: 'https://cdn.example.com/dir/_previews/a.webp',
      preview_remote_key: 'dir/_previews/a.webp',
      variants_generated: 1,
    });
    expect(variantEntry(img, 'original', 'webp')).toEqual({
      url: 'https://cdn.example.com/dir/a.webp',
      status: 'unknown',
      muted: false,
    });
    expect(variantEntry(img, 'preview', 'avif')).toEqual({
      url: 'https://cdn.example.com/dir/_previews/a.avif',
      status: 'unknown',
      muted: false,
    });
    // base 已是 webp，不需要额外 webp source
    expect(variantEntry(img, 'preview', 'webp')).toBeNull();
  });

  it('旧数据未生成变种时标记 muted', () => {
    const img = makeImage({ variants_generated: 0 });
    expect(variantEntry(img, 'original', 'webp')).toEqual({
      url: 'https://cdn.example.com/dir/a.webp',
      status: 'unknown',
      muted: true,
    });
  });

  it('旧规则扩展名判断不区分大小写', () => {
    const img = makeImage({ preview_url: 'https://cdn.example.com/dir/_previews/A.WEBP' });
    expect(variantEntry(img, 'preview', 'webp')).toBeNull();
  });

  it('done 返回对应 role 与 format 的完整明细', () => {
    const img = makeImage({ variant_details: JSON.stringify(details) });
    expect(variantEntry(img, 'original', 'webp')).toEqual({
      url: 'https://cdn.example.com/dir/_derived/a.png.webp',
      status: 'done',
      muted: false,
    });
    expect(variantEntry(img, 'preview', 'webp')).toEqual({
      url: 'https://cdn.example.com/dir/_derived/a.png.preview.webp',
      status: 'done',
      muted: false,
    });
  });

  it('skipped / failed 不返回地址并保留各自状态', () => {
    const img = makeImage({ variant_details: JSON.stringify(details) });
    expect(variantEntry(img, 'original', 'avif')).toEqual({
      url: null,
      status: 'skipped',
      muted: true,
    });
    expect(variantEntry(img, 'preview', 'avif')).toEqual({
      url: null,
      status: 'failed',
      muted: true,
    });
  });

  it('明细中不存在的变种视为不存在', () => {
    const img = makeImage({ variant_details: JSON.stringify([details[0]]) });
    expect(variantEntry(img, 'original', 'avif')).toEqual({
      url: null,
      status: 'skipped',
      muted: true,
    });
  });
});

describe('previewFallbackUrl', () => {
  it('优先使用预览地址，没有预览时回退原图', () => {
    expect(previewFallbackUrl(makeImage())).toBe(
      'https://cdn.example.com/dir/_derived/a.png.preview.webp',
    );
    expect(previewFallbackUrl(makeImage({ preview_url: null }))).toBe(
      'https://cdn.example.com/dir/a.png',
    );
  });
});
