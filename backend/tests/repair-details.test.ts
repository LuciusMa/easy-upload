import { describe, expect, it } from 'vitest';
import type {
  ImageRecord,
  VariantDetail,
  VariantFormat,
  VariantRole,
} from '../src/domain/entities.js';
import {
  areVariantsComplete,
  buildBaseDetails,
  hasRepairWork,
  isPreviewComplete,
  isVariantUsable,
  planRepairNeeds,
  setVariantDetail,
  type RepairNeeds,
} from '../src/domain/repairDetails.js';
import {
  areDerivativesEnabled,
  countGenerated,
  findVariant,
  parseVariantDetails,
  serializeVariantDetails,
} from '../src/domain/variants.js';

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

function variant(
  role: VariantRole,
  format: VariantFormat,
  status: VariantDetail['status'] = 'done',
  key = `${role}-${format}`,
): VariantDetail {
  return { role, format, status, key };
}

const noWork: RepairNeeds = {
  previewWebp: false,
  previewAvif: false,
  originalWebp: false,
  originalAvif: false,
};

const allWork: RepairNeeds = {
  previewWebp: true,
  previewAvif: true,
  originalWebp: true,
  originalAvif: true,
};

const defaultOptions = { preview: true, variants: true, force: false };

describe('planRepairNeeds', () => {
  it('没有可用派生文件时需要全部补齐', () => {
    expect(planRepairNeeds(makeImage(), new Set(), defaultOptions)).toEqual(allWork);
  });

  it('新目录与历史目录中的远端文件都能判定为已存在', () => {
    const modernKeys = new Set([
      'dir/_previews/a.webp',
      'dir/_derived/a.png.preview.avif',
      'dir/_derived/a.png.webp',
      'dir/_derived/a.png.avif',
    ]);
    const legacyKeys = new Set([
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
      'dir/a.webp',
      'dir/a.avif',
    ]);

    for (const remoteKeys of [modernKeys, legacyKeys]) {
      expect(planRepairNeeds(makeImage(), remoteKeys, defaultOptions)).toEqual(noWork);
    }
  });

  it('预览与原图的 AVIF 派生 key 不会互相替代', () => {
    const img = makeImage({
      preview_remote_key: null,
      variant_details: JSON.stringify([
        variant('preview', 'webp', 'skipped'),
        variant('original', 'webp'),
        variant('original', 'avif'),
      ]),
    });

    expect(
      planRepairNeeds(img, new Set(['dir/_derived/a.png.preview.avif']), defaultOptions),
    ).toEqual(noWork);
  });

  it('done 与 skipped 明细可用，failed 明细需要重新修复', () => {
    const usableDetails = [
      variant('preview', 'webp', 'skipped'),
      variant('preview', 'avif'),
      variant('original', 'webp'),
      variant('original', 'avif', 'skipped'),
    ];
    const failedDetails = usableDetails.map((item) => ({ ...item, status: 'failed' as const }));
    const usableImage = makeImage({
      preview_remote_key: null,
      variant_details: JSON.stringify(usableDetails),
    });
    const failedImage = makeImage({
      preview_remote_key: null,
      variant_details: JSON.stringify(failedDetails),
    });

    expect(planRepairNeeds(usableImage, new Set(), defaultOptions)).toEqual(noWork);
    expect(planRepairNeeds(failedImage, new Set(), defaultOptions)).toEqual(allWork);
  });

  it('preview 与 variants 开关分别控制修复范围', () => {
    expect(
      planRepairNeeds(makeImage(), new Set(), { preview: false, variants: true, force: false }),
    ).toEqual({ ...allWork, previewWebp: false, previewAvif: false });
    expect(
      planRepairNeeds(makeImage(), new Set(), { preview: true, variants: false, force: false }),
    ).toEqual({ ...allWork, originalWebp: false, originalAvif: false });
  });

  it('force 会无视已有文件，但仍遵守原图格式豁免', () => {
    const remoteKeys = new Set([
      'dir/_previews/a.webp',
      'dir/_derived/a.png.preview.avif',
      'dir/_derived/a.png.webp',
      'dir/_derived/a.png.avif',
    ]);
    const forceOptions = { preview: true, variants: true, force: true };

    expect(planRepairNeeds(makeImage(), remoteKeys, forceOptions)).toEqual(allWork);
    expect(
      planRepairNeeds(makeImage({ remote_key: 'dir/a.webp' }), remoteKeys, forceOptions),
    ).toEqual({ ...allWork, originalWebp: false });
    expect(
      planRepairNeeds(makeImage({ remote_key: 'dir/a.avif' }), remoteKeys, forceOptions),
    ).toEqual({ ...allWork, originalAvif: false });
    expect(
      planRepairNeeds(makeImage({ remote_key: 'dir/a.gif' }), remoteKeys, forceOptions),
    ).toEqual({ ...allWork, originalAvif: false });
  });

  it('预览复用原图时不能把原图当作独立预览', () => {
    const img = makeImage({
      preview_remote_key: 'dir/a.png',
      variant_details: JSON.stringify([
        variant('preview', 'webp', 'failed'),
        variant('preview', 'avif'),
        variant('original', 'webp'),
        variant('original', 'avif'),
      ]),
    });

    expect(planRepairNeeds(img, new Set(['dir/a.png']), defaultOptions)).toEqual({
      ...noWork,
      previewWebp: true,
    });
  });
});

describe('修复完成状态判断', () => {
  it('isVariantUsable 同时匹配 role、format 与状态', () => {
    const details = [variant('original', 'webp')];

    expect(isVariantUsable(details, 'original', 'webp')).toBe(true);
    expect(isVariantUsable(details, 'preview', 'webp')).toBe(false);
    expect(isVariantUsable(details, 'original', 'avif')).toBe(false);
    expect(isVariantUsable([variant('original', 'webp', 'skipped')], 'original', 'webp')).toBe(
      true,
    );
    expect(isVariantUsable([variant('original', 'webp', 'failed')], 'original', 'webp')).toBe(
      false,
    );
  });

  it('hasRepairWork 只在至少一项需要修复时返回 true', () => {
    expect(hasRepairWork(noWork)).toBe(false);
    for (const key of Object.keys(noWork) as Array<keyof RepairNeeds>) {
      expect(hasRepairWork({ ...noWork, [key]: true })).toBe(true);
    }
  });

  it('预览必须同时具备 webp 主体与 avif 变体', () => {
    const previewAvif = variant('preview', 'avif');

    expect(isPreviewComplete(makeImage(), [previewAvif])).toBe(true);
    expect(isPreviewComplete(makeImage({ preview_remote_key: 'dir/a.png' }), [previewAvif])).toBe(
      false,
    );
    expect(
      isPreviewComplete(makeImage({ preview_remote_key: 'dir/a.png' }), [
        variant('preview', 'webp', 'skipped'),
        previewAvif,
      ]),
    ).toBe(true);
    expect(isPreviewComplete(makeImage(), [variant('preview', 'avif', 'failed')])).toBe(false);
  });

  it.each([
    { key: 'dir/a.png', details: [] as VariantDetail[], expected: false },
    {
      key: 'dir/a.png',
      details: [variant('original', 'webp'), variant('original', 'avif')],
      expected: true,
    },
    { key: 'dir/a.png', details: [variant('original', 'webp')], expected: false },
    { key: 'dir/a.png', details: [variant('original', 'avif')], expected: false },
    {
      key: 'dir/a.png',
      details: [variant('original', 'webp', 'skipped'), variant('original', 'avif', 'skipped')],
      expected: true,
    },
    { key: 'dir/a.webp', details: [variant('original', 'avif')], expected: true },
    { key: 'dir/a.webp', details: [] as VariantDetail[], expected: false },
    { key: 'dir/a.avif', details: [variant('original', 'webp')], expected: true },
    { key: 'dir/a.avif', details: [] as VariantDetail[], expected: false },
    { key: 'dir/a.gif', details: [variant('original', 'webp')], expected: true },
    { key: 'dir/a.gif', details: [] as VariantDetail[], expected: false },
  ])('areVariantsComplete 按 $key 的原图格式判断完整性', ({ key, details, expected }) => {
    expect(areVariantsComplete(makeImage({ remote_key: key }), details)).toBe(expected);
  });
});

describe('buildBaseDetails 与 setVariantDetail', () => {
  it('旧记录根据远端真实文件补全四类明细及对应 URL', () => {
    const result = buildBaseDetails(
      makeImage(),
      {
        getOriginalURL: (key) => `original:${key}`,
        getPreviewURL: (key) => `preview:${key}`,
      },
      new Set(['dir/a.webp', 'dir/_previews/a.webp']),
    );

    expect(result).toEqual([
      {
        role: 'original',
        format: 'webp',
        key: 'dir/a.webp',
        url: 'original:dir/a.webp',
        status: 'done',
        reason: undefined,
      },
      {
        role: 'original',
        format: 'avif',
        key: 'dir/a.avif',
        url: 'original:dir/a.avif',
        status: 'skipped',
        reason: '未发现该派生文件',
      },
      {
        role: 'preview',
        format: 'webp',
        key: 'dir/_previews/a.webp',
        url: 'preview:dir/_previews/a.webp',
        status: 'done',
        reason: undefined,
      },
      {
        role: 'preview',
        format: 'avif',
        key: 'dir/_previews/a.avif',
        url: 'preview:dir/_previews/a.avif',
        status: 'skipped',
        reason: '未发现该派生文件',
      },
    ]);
  });

  it('已有明细原样沿用，不根据远端状态重建', () => {
    const existing = [variant('original', 'webp', 'failed', 'custom-key')];
    const result = buildBaseDetails(
      makeImage({ variant_details: JSON.stringify(existing) }),
      { getOriginalURL: () => 'unused', getPreviewURL: () => 'unused' },
      new Set(),
    );

    expect(result).toEqual(existing);
  });

  it('按 role + format 更新已有项，也能追加新项', () => {
    const details = [
      variant('original', 'webp', 'done', 'old-key'),
      variant('preview', 'webp', 'done', 'keep-key'),
    ];

    setVariantDetail(details, 'original', 'webp', {
      key: 'new-key',
      status: 'failed',
      reason: 'sharp 失败',
    });
    expect(details).toEqual([
      { role: 'original', format: 'webp', key: 'new-key', status: 'failed', reason: 'sharp 失败' },
      variant('preview', 'webp', 'done', 'keep-key'),
    ]);

    setVariantDetail(details, 'preview', 'webp', { key: 'preview-new-key', status: 'done' });
    expect(details[0]).toEqual({
      role: 'original',
      format: 'webp',
      key: 'new-key',
      status: 'failed',
      reason: 'sharp 失败',
    });
    expect(details[1]).toEqual({
      role: 'preview',
      format: 'webp',
      key: 'preview-new-key',
      status: 'done',
    });

    setVariantDetail(details, 'original', 'avif', { key: 'added-key', status: 'done' });
    expect(details).toHaveLength(3);
    expect(details[2]).toEqual({
      role: 'original',
      format: 'avif',
      key: 'added-key',
      status: 'done',
    });
  });
});

describe('变种明细解析与统计', () => {
  it('空值、非法 JSON 与非数组统一返回空数组', () => {
    for (const input of [undefined, null, '', 'not-json', '{}', 'null']) {
      expect(parseVariantDetails(input)).toEqual([]);
    }
  });

  it('过滤字段缺失或类型错误的数组项', () => {
    const valid = variant('original', 'webp');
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

  it('序列化、查找与 done 数量统计保持明细语义', () => {
    const originalWebp = variant('original', 'webp');
    const previewWebp = variant('preview', 'webp', 'skipped');
    const originalAvif = variant('original', 'avif', 'failed');
    const details = [originalWebp, previewWebp, originalAvif];

    expect(serializeVariantDetails([])).toBe('[]');
    expect(parseVariantDetails(serializeVariantDetails(details))).toEqual(details);
    expect(findVariant(details, 'preview', 'webp')).toEqual(previewWebp);
    expect(findVariant(details, 'preview', 'avif')).toBeUndefined();
    expect(countGenerated(details)).toBe(1);
  });

  it('派生文件配置仅在显式 false 时关闭', () => {
    expect(areDerivativesEnabled()).toBe(true);
    expect(areDerivativesEnabled(null)).toBe(true);
    expect(areDerivativesEnabled({})).toBe(true);
    expect(areDerivativesEnabled({ generateDerivatives: true })).toBe(true);
    expect(areDerivativesEnabled({ generateDerivatives: false })).toBe(false);
  });
});
