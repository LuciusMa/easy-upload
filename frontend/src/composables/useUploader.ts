import { computed, reactive, ref } from 'vue';
import { uploadApi } from '@/api';
import type { UploadFileStatus } from '@/api/types';
import { useUploadProgress, type ProgressSubscription } from './useUploadProgress';

export interface UploadItem {
  key: string;
  file: File;
  relativePath: string;
  status: UploadFileStatus | 'pending';
  progress: number;
  error?: string;
  batchId?: string;
  /** dedup_hit 时后端回传的原图 URL */
  dedupOriginalUrl?: string;
  /** dedup_hit 时后端回传的预览 URL */
  dedupPreviewUrl?: string | null;
}

export interface PickedInput {
  file: File;
  relativePath: string;
}

export interface AddFilesResult {
  /** 实际加入队列的数量 */
  added: number;
  /** 因正在上传而忽略的重复文件数量 */
  skipped: number;
}

export interface UploadSummary {
  total: number;
  active: number;
  failed: number;
  finished: number;
  percent: number;
}

const BATCH_SIZE = 90; // 后端单次上限 100，留余量

/** 未到终态、正在处理中的状态 */
const ACTIVE_STATUSES = new Set<UploadItem['status']>(['pending', 'compressing', 'uploading']);
const TERMINAL_STATUSES = new Set<UploadItem['status']>(['done', 'dedup_hit', 'skipped', 'failed']);

/** 任务级终态 */
const TASK_TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);

/** 非终态的阶段顺序，用于合并乱序到达的事件与快照 */
const STATUS_RANK: Partial<Record<UploadItem['status'], number>> = {
  pending: 0,
  compressing: 1,
  uploading: 2,
};

interface IncomingFileState {
  status: UploadFileStatus;
  progress: number;
  error?: string | null;
  dedupOriginalUrl?: string;
  dedupPreviewUrl?: string | null;
}

let keySeq = 0;

// ===== 全局上传队列 =====
// 队列放在模块级：切换到图库/设置等页面后上传继续、进度不丢失；
// 同时所有页面共享同一份队列，避免各自维护导致重复上传。
const items = reactive<UploadItem[]>([]);
const uploading = ref(false);
let resolveProviderId: () => number | null = () => null;
let flushPromise: Promise<void> | null = null;
const progress = useUploadProgress();

const summary = computed<UploadSummary>(() => {
  const total = items.length;
  const active = items.filter((i) => ACTIVE_STATUSES.has(i.status)).length;
  const failed = items.filter((i) => i.status === 'failed').length;
  const finished = items.filter(
    (i) => i.status === 'done' || i.status === 'dedup_hit' || i.status === 'skipped',
  ).length;
  const percent = total
    ? Math.round(items.reduce((sum, i) => sum + (i.progress || 0), 0) / total)
    : 0;
  return { total, active, failed, finished, percent };
});

function hasActiveUploads(): boolean {
  return items.some((i) => ACTIVE_STATUSES.has(i.status));
}

// 关闭页面/刷新会中断正在进行的上传，给出浏览器原生提示
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if (!hasActiveUploads()) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

/**
 * 合并单文件状态。WebSocket 事件与 HTTP 快照可能乱序到达：
 * 终态以最新一次为准，非终态只在阶段/进度前进时覆盖，避免状态回退。
 */
function applyFileState(item: UploadItem, next: IncomingFileState): void {
  if (!TERMINAL_STATUSES.has(next.status)) {
    if (TERMINAL_STATUSES.has(item.status)) return;
    const currentRank = STATUS_RANK[item.status] ?? 0;
    const nextRank = STATUS_RANK[next.status] ?? 0;
    if (nextRank < currentRank) return;
    if (nextRank === currentRank && next.progress < item.progress) return;
  }

  item.status = next.status;
  item.progress = next.progress;
  if (next.error) item.error = next.error;
  if (next.dedupOriginalUrl !== undefined) {
    item.dedupOriginalUrl = next.dedupOriginalUrl;
  }
  if (next.dedupPreviewUrl !== undefined) {
    item.dedupPreviewUrl = next.dedupPreviewUrl;
  }
}

/**
 * 用任务状态接口校正批次内文件状态。
 * 秒传批次可能在 WebSocket 订阅建立前就处理完成，仅靠推送会漏事件；
 * 返回 true 表示任务已到终态，可以结束订阅。
 */
async function reconcileBatch(batchId: string, batch: UploadItem[]): Promise<boolean> {
  try {
    const result = await uploadApi.status(batchId);
    if (!result?.task) return false;
    for (const file of result.files) {
      const item = batch.find((i) => i.relativePath === file.relative_path);
      if (!item) continue;
      applyFileState(item, {
        status: file.status,
        progress: file.progress,
        error: file.error_message,
        dedupOriginalUrl: file.dedupOriginalUrl,
        dedupPreviewUrl: file.dedupPreviewUrl,
      });
    }
    return TASK_TERMINAL_STATUSES.has(result.task.status);
  } catch {
    return false;
  }
}

/**
 * 上传队列管理：维护上传项状态，分批提交，订阅 WebSocket 进度。
 * 状态为全局单例，组件重新挂载后仍可看到未完成/已完成的上传。
 */
export function useUploader(getProviderConfigId?: () => number | null) {
  if (getProviderConfigId) resolveProviderId = getProviderConfigId;

  /**
   * 加入队列。正在排队/上传中的同名文件会被忽略，防止并发重复上传。
   */
  function addFiles(picked: PickedInput[], autoStart = true): AddFilesResult {
    const providerConfigId = resolveProviderId();
    if (!providerConfigId) {
      throw new Error('请先选择图床');
    }

    const activePaths = new Set(
      items.filter((i) => ACTIVE_STATUSES.has(i.status)).map((i) => i.relativePath),
    );
    const existingPaths = new Set(items.map((i) => i.relativePath));
    let added = 0;
    let skipped = 0;

    for (const p of picked) {
      if (activePaths.has(p.relativePath)) {
        skipped += 1;
        continue;
      }
      let rel = p.relativePath;
      // 同队列内重名加序号，保证批次内 relativePath 唯一
      let n = 1;
      while (existingPaths.has(rel)) {
        const dot = p.relativePath.lastIndexOf('.');
        rel =
          dot > 0
            ? `${p.relativePath.slice(0, dot)}(${n})${p.relativePath.slice(dot)}`
            : `${p.relativePath}(${n})`;
        n += 1;
      }
      existingPaths.add(rel);
      items.push({
        key: `${Date.now()}-${keySeq++}`,
        file: p.file,
        relativePath: rel,
        status: 'pending',
        progress: 0,
      });
      added += 1;
    }

    if (autoStart && added > 0) {
      void flush();
    }
    return { added, skipped };
  }

  /**
   * 把 pending 项分批提交上传。
   * 使用同一个 Promise 串行消费：上传过程中新增的文件会在当前批次结束后继续提交，
   * 不会重复提交同一批文件。
   */
  function flush(): Promise<void> {
    if (flushPromise) return flushPromise;
    const providerConfigId = resolveProviderId();
    if (!providerConfigId) return Promise.resolve();

    flushPromise = (async () => {
      uploading.value = true;
      try {
        for (;;) {
          const pending = items.filter((i) => i.status === 'pending');
          if (!pending.length) break;
          const batch = pending.slice(0, BATCH_SIZE);
          try {
            await submitBatch(providerConfigId, batch);
          } catch (e) {
            // 单个批次提交失败不影响后续出队，标记失败后由用户重试
            const msg = (e as Error).message || '上传请求失败';
            for (const item of batch) {
              if (ACTIVE_STATUSES.has(item.status)) {
                item.status = 'failed';
                item.error = msg;
              }
            }
          }
        }
      } finally {
        uploading.value = false;
        flushPromise = null;
      }
    })();
    return flushPromise;
  }

  async function submitBatch(providerConfigId: number, batch: UploadItem[]): Promise<void> {
    const formData = new FormData();
    formData.append('providerConfigId', String(providerConfigId));
    formData.append(
      'manifest',
      JSON.stringify(batch.map((i) => ({ relativePath: i.relativePath }))),
    );
    for (const item of batch) {
      formData.append('files', item.file, item.relativePath.split('/').pop() ?? item.relativePath);
      item.status = 'uploading';
    }

    const { batchId } = await uploadApi.start(formData, (percent) => {
      // 传输阶段占进度条的 0~15%，服务端压缩/上传阶段由 WebSocket 事件推进
      const value = Math.min(15, Math.round((percent / 100) * 15));
      for (const item of batch) {
        if (item.status === 'uploading' && value > item.progress) item.progress = value;
      }
    });
    for (const item of batch) {
      item.batchId = batchId;
    }

    let subscription: ProgressSubscription | null = null;
    subscription = progress.connect(batchId, {
      onOpen: () => {
        // 订阅建立时先拉一次快照：批次（尤其全秒传）可能在订阅前就已处理完
        void reconcileBatch(batchId, batch).then((finished) => {
          if (finished) subscription?.stop();
        });
      },
      onFile: (e) => {
        const item = batch.find((i) => i.relativePath === e.relativePath);
        if (!item) return;
        applyFileState(item, {
          status: (e.status as UploadFileStatus) ?? item.status,
          progress: e.progress,
          error: e.error,
          dedupOriginalUrl: e.dedupOriginalUrl,
          dedupPreviewUrl: e.dedupPreviewUrl,
        });
      },
      onTask: () => {
        // 批次结束：以任务快照为准校正漏掉的进度事件，避免把成功的秒传误判为失败
        void reconcileBatch(batchId, batch).then(() => {
          for (const item of batch) {
            if (ACTIVE_STATUSES.has(item.status)) {
              item.status = 'failed';
              item.error = '连接中断，请重试';
            }
          }
          subscription?.stop();
        });
      },
      onClosed: () => {
        for (const item of batch) {
          if (item.status === 'pending') item.status = 'uploading';
        }
      },
    });
  }

  function retry(targets: UploadItem[]): void {
    for (const item of targets) {
      item.status = 'pending';
      item.progress = 0;
      item.error = undefined;
      item.batchId = undefined;
    }
    void flush();
  }

  function clearDone(): void {
    for (let i = items.length - 1; i >= 0; i--) {
      const s = items[i]!.status;
      if (s === 'done' || s === 'dedup_hit' || s === 'skipped') {
        items.splice(i, 1);
      }
    }
  }

  function clearAll(): void {
    items.splice(0, items.length);
  }

  return { items, uploading, summary, addFiles, retry, clearDone, clearAll, flush };
}

/** 测试用：清空全局队列并断开所有进度连接 */
export function resetUploadQueue(): void {
  items.splice(0, items.length);
  uploading.value = false;
  flushPromise = null;
  progress.stopAll();
}
