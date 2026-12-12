import { describe, expect, it } from 'vitest';
import type { ImageRecord } from '@/api/types';
import { collectDeleteTargetKeys } from './deleteTargets';

function makeImage(overrides: Partial<ImageRecord> = {}): ImageRecord {
  return {
    id: 1,
    provider_config_id: 1,
    folder_id: null,
    original_name: 'a.png',
    remote_key: 'dir/a.png',
    preview_remote_key: 'dir/_previews/a.webp',
    original_url: 'https://cdn.example.com/dir/a.png',
    preview_url: 'https://cdn.example.com/dir/_previews/a.webp',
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
    variants_generated: 1,
    created_at: '2026-12-09 00:00:00',
    updated_at: '2026-12-09 00:00:00',
    ...overrides,
  };
}

describe('collectDeleteTargetKeys 使用变种明细', () => {
  const details = [
    { role: 'original' as const, format: 'webp' as const, key: 'dir/_derived/a.png.webp', status: 'done' as const },
    { role: 'original' as const, format: 'avif' as const, key: 'dir/_derived/a.png.avif', status: 'failed' as const, reason: 'x' },
    { role: 'preview' as const, format: 'webp' as const, key: 'dir/_derived/a.png.preview.webp', status: 'done' as const },
    { role: 'preview' as const, format: 'avif' as const, key: 'dir/_derived/a.png.preview.avif', status: 'skipped' as const, reason: 'y' },
  ];

  it('只展示 done 状态的变种', () => {
    expect(
      collectDeleteTargetKeys(
        makeImage({
          variant_details: JSON.stringify(details),
          preview_remote_key: 'dir/_derived/a.png.preview.webp',
        }),
      ),
    ).toEqual([
      'dir/a.png',
      'dir/_derived/a.png.webp',
      'dir/_derived/a.png.preview.webp',
    ]);
  });

  it('按白名单顺序展示全部 done 角色与格式', () => {
    const allDone = details.map((item) => ({ ...item, status: 'done' as const }));
    expect(
      collectDeleteTargetKeys(
        makeImage({
          variant_details: JSON.stringify(allDone),
          preview_remote_key: 'dir/_derived/a.png.preview.webp',
        }),
      ),
    ).toEqual([
      'dir/a.png',
      'dir/_derived/a.png.webp',
      'dir/_derived/a.png.avif',
      'dir/_derived/a.png.preview.webp',
      'dir/_derived/a.png.preview.avif',
    ]);
  });

  it('明细未覆盖独立预览时保留 preview_remote_key 兜底', () => {
    expect(
      collectDeleteTargetKeys(makeImage({ variant_details: JSON.stringify([details[0]]) })),
    ).toEqual(['dir/a.png', 'dir/_derived/a.png.webp', 'dir/_previews/a.webp']);
  });
});

describe('collectDeleteTargetKeys', () => {
  it('PNG 展示原图、变体、预览与预览 AVIF', () => {
    expect(collectDeleteTargetKeys(makeImage())).toEqual([
      'dir/a.png',
      'dir/a.webp',
      'dir/a.avif',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
  });

  it('WebP 原图不重复展示 WebP 变体', () => {
    expect(
      collectDeleteTargetKeys(
        makeImage({ remote_key: 'dir/a.webp', content_type: 'image/webp' }),
      ),
    ).toEqual([
      'dir/a.webp',
      'dir/a.avif',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
  });

  it('AVIF 原图不展示原图级变体', () => {
    expect(
      collectDeleteTargetKeys(
        makeImage({ remote_key: 'dir/a.avif', content_type: 'image/avif' }),
      ),
    ).toEqual(['dir/a.avif', 'dir/_previews/a.webp', 'dir/_previews/a.avif']);
  });

  it('GIF 不展示原图 AVIF 变体', () => {
    expect(
      collectDeleteTargetKeys(
        makeImage({ remote_key: 'dir/a.gif', content_type: 'image/gif' }),
      ),
    ).toEqual([
      'dir/a.gif',
      'dir/a.webp',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
  });

  it('没有预览地址时只展示原图与原图变体', () => {
    expect(collectDeleteTargetKeys(makeImage({ preview_remote_key: null }))).toEqual([
      'dir/a.png',
      'dir/a.webp',
      'dir/a.avif',
    ]);
  });

  it('点位于文件名开头时仍按实际扩展名判断', () => {
    expect(
      collectDeleteTargetKeys(makeImage({ remote_key: '.avif', preview_remote_key: null })),
    ).toEqual(['.avif']);
  });

  it('预览复用原图时不重复展示预览', () => {
    expect(
      collectDeleteTargetKeys(
        makeImage({ remote_key: 'a.png', preview_remote_key: 'a.png' }),
      ),
    ).toEqual(['a.png', 'a.webp', 'a.avif']);
  });
});
