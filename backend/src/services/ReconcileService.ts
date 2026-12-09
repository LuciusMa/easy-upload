import type { IRepository } from '../domain/IRepository.js';
import type { ImageRecord, VariantDetail } from '../domain/entities.js';
import type { IImageProvider, ListObjectResult } from '../domain/IImageProvider.js';
import {
  DERIVED_DIR,
  LEGACY_PREVIEW_DIR,
  isImageKey,
} from '../domain/naming.js';
import type { ProviderService } from './ProviderService.js';
import { QUERY_ALL_LIMIT } from '../domain/limits.js';
import type { Logger } from '../shared/logger.js';
import {
  classifyLegacyKey,
  diffScope,
  emptyCounts,
  topLevelOf,
  type DiffKind,
  type ReconcileItem,
  type ReconcileScopeResult,
} from '../domain/reconcile.js';
import {
  countGenerated,
  parseVariantDetails,
  serializeVariantDetails,
} from '../domain/variants.js';

export interface ReconcileReport {
  providerConfigId: number;
  scope: 'folder' | 'all';
  /** 文件夹作用域为规范化后的路径；全库为 null */
  folderPath: string | null;
  scannedObjects: number;
  assetCount: number;
  counts: Record<DiffKind, number>;
  scopes: ReconcileScopeResult[];
}

export interface AdoptLegacyResult {
  providerConfigId: number;
  /** 与对账报告一致：文件夹作用域为路径，全库为 null */
  folderPath: string | null;
  /** 成功补写明细的记录数 */
  adoptedAssets: number;
  /** 补写的变种明细条数 */
  adoptedVariants: number;
  /** 因记录已有明细或条目无法归类而跳过的条数 */
  skipped: number;
}

/**
 * 对账服务：把远端对象与本地索引比对，产出差异报告。
 *
 * 只读：不修改数据库，也不删除/上传任何远端对象。
 * 同一图床同一时间只允许一个对账任务。
 */
export class ReconcileService {
  private running = new Set<number>();

  constructor(
    private readonly repo: IRepository,
    private readonly providers: ProviderService,
    private readonly logger: Logger,
  ) {}

  async run(providerConfigId: number, folderPath?: string): Promise<ReconcileReport> {
    if (this.running.has(providerConfigId)) {
      throw new Error('该图床已有对账任务在执行，请等待完成');
    }
    this.running.add(providerConfigId);
    try {
      return await this.execute(providerConfigId, folderPath);
    } finally {
      this.running.delete(providerConfigId);
    }
  }

  /**
   * 采纳「疑似历史派生」对象：把远端确实存在的旧变种写回变种明细。
   *
   * 只处理原本没有明细的记录，已有明细的记录整体跳过，避免覆盖真实状态。
   * 写前重跑对账，保证只采纳当前远端仍存在的对象。
   */
  async adoptLegacy(providerConfigId: number, folderPath?: string): Promise<AdoptLegacyResult> {
    if (this.running.has(providerConfigId)) {
      throw new Error('该图床已有对账任务在执行，请等待完成');
    }
    this.running.add(providerConfigId);
    try {
      return await this.executeAdopt(providerConfigId, folderPath);
    } finally {
      this.running.delete(providerConfigId);
    }
  }

  private async execute(
    providerConfigId: number,
    folderPath?: string,
  ): Promise<ReconcileReport> {
    const record = await this.providers.getRecord(providerConfigId);
    const provider = this.providers.instantiate(record);
    const assets = await this.repo.image.findAll({
      providerConfigId,
      limit: QUERY_ALL_LIMIT,
      offset: 0,
    });
    return this.buildReport(providerConfigId, provider, assets, folderPath);
  }

  private async executeAdopt(
    providerConfigId: number,
    folderPath?: string,
  ): Promise<AdoptLegacyResult> {
    const record = await this.providers.getRecord(providerConfigId);
    const provider = this.providers.instantiate(record);
    const assets = await this.repo.image.findAll({
      providerConfigId,
      limit: QUERY_ALL_LIMIT,
      offset: 0,
    });
    const report = await this.buildReport(providerConfigId, provider, assets, folderPath);

    const grouped = new Map<number, ReconcileItem[]>();
    for (const scope of report.scopes) {
      for (const item of scope.items) {
        if (item.kind !== 'legacy_variant' || item.assetId === undefined) continue;
        const list = grouped.get(item.assetId) ?? [];
        list.push(item);
        grouped.set(item.assetId, list);
      }
    }

    let adoptedAssets = 0;
    let adoptedVariants = 0;
    let skipped = 0;

    for (const [assetId, items] of grouped) {
      // 采纳前重新读取，避免覆盖期间已经写入的明细；只处理原本没有明细的记录。
      const current = await this.repo.image.findById(assetId);
      if (!current || current.provider_config_id !== providerConfigId) {
        skipped += items.length;
        continue;
      }
      if (parseVariantDetails(current.variant_details).length > 0) {
        skipped += items.length;
        continue;
      }

      const details: VariantDetail[] = [];
      const patch: Partial<ImageRecord> = {};
      for (const item of items) {
        const classified =
          item.role && item.format
            ? { role: item.role, format: item.format }
            : classifyLegacyKey(current, item.key);
        if (!classified) {
          skipped++;
          continue;
        }
        const { role, format } = classified;
        const url =
          role === 'preview'
            ? provider.getPreviewURL(item.key)
            : provider.getOriginalURL(item.key);
        details.push({
          role,
          format,
          key: item.key,
          url,
          status: 'done',
          ...(item.size !== undefined ? { bytes: item.size } : {}),
        });
        // 预览 webp 是记录的预览主对象，同步对齐字段，展示与删除都依赖它
        if (role === 'preview' && format === 'webp') {
          patch.preview_remote_key = item.key;
          patch.preview_url = url;
          patch.preview_size = item.size ?? null;
        }
      }

      if (details.length === 0) continue;

      await this.repo.image.update(assetId, {
        ...patch,
        variant_details: serializeVariantDetails(details),
        variants_generated: countGenerated(details),
      });
      adoptedAssets++;
      adoptedVariants += details.length;
    }

    this.logger.info('采纳历史派生对象', {
      providerConfigId,
      folderPath: report.folderPath,
      adoptedAssets,
      adoptedVariants,
      skipped,
    });

    return {
      providerConfigId,
      folderPath: report.folderPath,
      adoptedAssets,
      adoptedVariants,
      skipped,
    };
  }

  /** 基于已取到的本地资产与远端对象计算报告（对账与采纳共用） */
  private async buildReport(
    providerConfigId: number,
    provider: IImageProvider,
    assets: ImageRecord[],
    folderPath?: string,
  ): Promise<ReconcileReport> {
    if (folderPath !== undefined) {
      const scopePath = folderPath.replace(/^\/+|\/+$/g, '');
      const prefix = scopePath ? `${scopePath}/` : '';
      const remote = (await provider.listObjects(prefix)).objects.filter(
        (o) =>
          isImageKey(o.remoteKey) &&
          (scopePath ? o.remoteKey.startsWith(prefix) : !o.remoteKey.includes('/')),
      );
      const scopedAssets = assets.filter((a) => assetInScope(a, scopePath));
      const scope = diffScope(scopedAssets, remote, scopePath);
      this.logger.info('对账完成', {
        providerConfigId,
        folderPath: scopePath,
        objects: remote.length,
        assets: scopedAssets.length,
        diffs: scope.items.length,
      });
      return {
        providerConfigId,
        scope: 'folder',
        folderPath: scopePath,
        scannedObjects: remote.length,
        assetCount: scopedAssets.length,
        counts: scope.counts,
        scopes: [scope],
      };
    }

    // 全库：一次拉取，按顶层目录分组；根目录直挂对象与未知顶层目录一并覆盖。
    // 非图片对象不在图片管理范围内（与同步口径一致），直接忽略。
    const remote = (await provider.listObjects('')).objects.filter((o) => isImageKey(o.remoteKey));
    const remoteByTop = new Map<string, ListObjectResult[]>();
    for (const obj of remote) {
      // 顶层的 _derived / _previews 只可能派生自根目录资产，归入根作用域
      const top = topLevelOf(obj.remoteKey);
      const group = top === DERIVED_DIR || top === LEGACY_PREVIEW_DIR ? '' : top;
      const list = remoteByTop.get(group) ?? [];
      list.push(obj);
      remoteByTop.set(group, list);
    }

    const assetsByTop = new Map<string, ImageRecord[]>();
    for (const asset of assets) {
      // 资产的 folder_path 是目录（不含文件名），取第一段作为顶层分组
      const top = asset.folder_path ? asset.folder_path.split('/')[0]! : '';
      const list = assetsByTop.get(top) ?? [];
      list.push(asset);
      assetsByTop.set(top, list);
    }

    const tops = [...new Set([...remoteByTop.keys(), ...assetsByTop.keys()])].sort();
    const scopes = tops.map((top) =>
      diffScope(assetsByTop.get(top) ?? [], remoteByTop.get(top) ?? [], top),
    );

    const counts = emptyCounts();
    for (const scope of scopes) {
      for (const kind of Object.keys(counts) as DiffKind[]) {
        counts[kind] += scope.counts[kind];
      }
    }

    this.logger.info('全库对账完成', {
      providerConfigId,
      objects: remote.length,
      assets: assets.length,
      folders: scopes.length,
      diffs: scopes.reduce((sum, s) => sum + s.items.length, 0),
    });

    return {
      providerConfigId,
      scope: 'all',
      folderPath: null,
      scannedObjects: remote.length,
      assetCount: assets.length,
      counts,
      scopes,
    };
  }
}

function assetInScope(asset: ImageRecord, scopePath: string): boolean {
  if (scopePath === '') return asset.folder_path === '';
  return asset.folder_path === scopePath || asset.folder_path.startsWith(`${scopePath}/`);
}
