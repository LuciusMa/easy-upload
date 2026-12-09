/**
 * 上传进度追踪：内存态任务进度，通过监听器推给 WebSocket 层。
 */

export interface FileProgressEvent {
  batchId: string;
  fileId: number;
  relativePath: string;
  status: string;
  progress: number;
  error?: string;
  imageId?: number;
  dedupHit?: boolean;
  /** 秒传命中时：已存在图片的原图 URL（让前端直接展示可用链接） */
  dedupOriginalUrl?: string;
  /** 秒传命中时：已存在图片的预览 URL */
  dedupPreviewUrl?: string | null;
}

export interface TaskProgressEvent {
  batchId: string;
  status: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
}

type Listener = (event: FileProgressEvent | TaskProgressEvent) => void;

export class ProgressTracker {
  private listeners = new Map<string, Set<Listener>>();

  subscribe(batchId: string, listener: Listener): () => void {
    let set = this.listeners.get(batchId);
    if (!set) {
      set = new Set();
      this.listeners.set(batchId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(batchId);
    };
  }

  emit(batchId: string, event: FileProgressEvent | TaskProgressEvent): void {
    const set = this.listeners.get(batchId);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(event);
      } catch {
        // 单个订阅者异常不影响其他
      }
    }
  }
}
