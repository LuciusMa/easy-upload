import type { VariantDetail, VariantFormat, VariantRole } from './entities.js';
import type { PreviewResult, VariantsResult } from './IImageProcessor.js';
import { PREVIEW_CONTENT_TYPE } from './IImageProcessor.js';
import type { IImageProvider, UploadParams } from './IImageProvider.js';
import { buildDerivedKey } from './naming.js';
import { DERIVATIVES_DISABLED_REASON } from './variants.js';

export interface PendingUpload {
  params: UploadParams;
  required: boolean;
  detail?: VariantDetail;
}

export interface UploadPlanInput {
  provider: Pick<IImageProvider, 'getOriginalURL' | 'getPreviewURL'>;
  /** 冲突处理后的最终原图 key */
  finalKey: string;
  /** 原图内容 */
  buffer: Buffer;
  /** 原图 MIME */
  contentType: string;
  /** 是否生成派生文件；false 时只上传原图（默认 true） */
  derivatives?: boolean;
  preview: PreviewResult;
  /** 预览级 AVIF（预览未跳过且生成成功时存在） */
  previewAvif: Buffer | undefined;
  originalVariants: VariantsResult;
}

/** 派生文件的全部角色与格式，顺序与删除流水线保持一致 */
const VARIANT_SLOTS: Array<[VariantRole, VariantFormat]> = [
  ['original', 'webp'],
  ['original', 'avif'],
  ['preview', 'webp'],
  ['preview', 'avif'],
];

export interface UploadPlan {
  /** 本次需要上传的对象：原图 + 原图变体 + 预览图 */
  pending: PendingUpload[];
  /** 与远端对象一一对应的变种明细 */
  details: VariantDetail[];
  previewRemoteKey: string;
  previewUrl: string;
  previewSize: number;
}

/**
 * 组装一次图片上传的全部对象与变种明细（纯函数）。
 * GitHub 等图床会把 pending 合并成一次提交；其他图床逐个上传。
 */
export function buildUploadPlan(input: UploadPlanInput): UploadPlan {
  const { provider, finalKey, buffer, contentType, derivatives } = input;

  // 关闭派生文件：只上传原图，用 4 条 skipped 明细标记"按规则不生成"，
  // 避免删除流程回退到按命名规则推导而请求不存在的远端对象。
  if (derivatives === false) {
    return {
      pending: [{ params: { file: buffer, remoteKey: finalKey, contentType }, required: true }],
      details: VARIANT_SLOTS.map(([role, format]) => ({
        role,
        format,
        key: buildDerivedKey(finalKey, role, format),
        status: 'skipped' as const,
        reason: DERIVATIVES_DISABLED_REASON,
      })),
      previewRemoteKey: finalKey,
      previewUrl: provider.getOriginalURL(finalKey),
      previewSize: 0,
    };
  }

  const { preview, previewAvif, originalVariants } = input;

  const pending: PendingUpload[] = [
    {
      params: { file: buffer, remoteKey: finalKey, contentType },
      required: true,
    },
  ];
  const details: VariantDetail[] = [];

  // 原图级变体：统一写入 _derived/，保留完整原文件名避免同名不同扩展名互相覆盖
  for (const format of ['webp', 'avif'] as const) {
    const key = buildDerivedKey(finalKey, 'original', format);
    const variantBuffer = originalVariants[format];
    if (!variantBuffer) {
      const error = originalVariants.errors?.[format];
      details.push({
        role: 'original',
        format,
        key,
        status: error ? 'failed' : 'skipped',
        reason: error ?? originalVariants.skipped?.[format] ?? '未生成',
      });
      continue;
    }
    const detail: VariantDetail = {
      role: 'original',
      format,
      key,
      url: provider.getOriginalURL(key),
      status: 'done',
      bytes: variantBuffer.length,
    };
    details.push(detail);
    pending.push({
      params: { file: variantBuffer, remoteKey: key, contentType: `image/${format}` },
      required: false,
      detail,
    });
  }

  let previewRemoteKey: string;
  let previewUrl: string;
  let previewSize: number;

  if (!preview.skipped) {
    previewRemoteKey = buildDerivedKey(finalKey, 'preview', 'webp');
    previewUrl = provider.getPreviewURL(previewRemoteKey);
    previewSize = preview.buffer.byteLength;
    const previewDetail: VariantDetail = {
      role: 'preview',
      format: 'webp',
      key: previewRemoteKey,
      url: previewUrl,
      status: 'done',
      bytes: previewSize,
    };
    details.push(previewDetail);
    pending.push({
      params: {
        file: preview.buffer,
        remoteKey: previewRemoteKey,
        contentType: PREVIEW_CONTENT_TYPE,
      },
      required: true,
      detail: previewDetail,
    });

    const previewAvifKey = buildDerivedKey(finalKey, 'preview', 'avif');
    if (previewAvif) {
      const avifDetail: VariantDetail = {
        role: 'preview',
        format: 'avif',
        key: previewAvifKey,
        url: provider.getPreviewURL(previewAvifKey),
        status: 'done',
        bytes: previewAvif.length,
      };
      details.push(avifDetail);
      pending.push({
        params: { file: previewAvif, remoteKey: previewAvifKey, contentType: 'image/avif' },
        required: false,
        detail: avifDetail,
      });
    } else {
      details.push({
        role: 'preview',
        format: 'avif',
        key: previewAvifKey,
        status: 'skipped',
        reason: '预览 AVIF 未生成',
      });
    }
  } else {
    // 原图足够小：直接复用原图作为预览
    previewRemoteKey = finalKey;
    previewUrl = provider.getOriginalURL(finalKey);
    previewSize = buffer.byteLength;
    details.push({
      role: 'preview',
      format: 'webp',
      key: finalKey,
      status: 'skipped',
      reason: '复用原图，未生成独立预览',
    });
    details.push({
      role: 'preview',
      format: 'avif',
      key: finalKey,
      status: 'skipped',
      reason: '复用原图，未生成独立预览',
    });
  }

  return { pending, details, previewRemoteKey, previewUrl, previewSize };
}
