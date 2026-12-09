import { describe, expect, it } from 'vitest';
import type { ImageRecord } from '@/api/types';
import { parseVariantDetails, variantEntry } from './variants';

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
});

describe('variantEntry', () => {
  it('旧数据按命名规则推导（无明细）', () => {
    const img = makeImage({
      preview_url: 'https://cdn.example.com/dir/_previews/a.webp',
      preview_remote_key: 'dir/_previews/a.webp',
      variants_generated: 1,
    });
    expect(variantEntry(img, 'original', 'webp')?.url).toBe(
      'https://cdn.example.com/dir/a.webp',
    );
    expect(variantEntry(img, 'preview', 'avif')?.url).toBe(
      'https://cdn.example.com/dir/_previews/a.avif',
    );
    // base 已是 webp，不需要额外 webp source
    expect(variantEntry(img, 'preview', 'webp')).toBeNull();
  });

  it('旧数据未生成变种时标记 muted', () => {
    const img = makeImage({ variants_generated: 0 });
    expect(variantEntry(img, 'original', 'webp')?.muted).toBe(true);
  });

  it('done 返回明细中的 url', () => {
    const img = makeImage({ variant_details: JSON.stringify(details) });
    expect(variantEntry(img, 'original', 'webp')?.url).toBe(
      'https://cdn.example.com/dir/_derived/a.png.webp',
    );
  });

  it('skipped / failed 不返回地址', () => {
    const img = makeImage({ variant_details: JSON.stringify(details) });
    expect(variantEntry(img, 'original', 'avif')?.url).toBeNull();
    expect(variantEntry(img, 'preview', 'avif')?.url).toBeNull();
  });

  it('明细中不存在的变种视为不存在', () => {
    const img = makeImage({ variant_details: JSON.stringify([details[0]]) });
    expect(variantEntry(img, 'original', 'avif')?.url).toBeNull();
  });
});
