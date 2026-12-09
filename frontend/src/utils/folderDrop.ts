/** 支持选择、拖拽、粘贴的图片文件统一结构 */
export interface PickedFile {
  file: File;
  relativePath: string;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif|tiff?)$/i;

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXT.test(file.name);
}

function shouldSkip(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

// ============ File System Access API ============

interface FsFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

interface FsDirectoryHandle {
  kind: 'directory';
  name: string;
  values: () => AsyncIterableIterator<FsFileHandle | FsDirectoryHandle>;
}

interface DirectoryPickerWindow {
  showDirectoryPicker?: () => Promise<FsDirectoryHandle>;
}

export type DirectoryPickResult = PickedFile[] | 'unsupported' | 'aborted' | 'failed';

/**
 * 优先使用 File System Access API：
 * 部分浏览器/WebView 对 webkitdirectory input 只弹普通文件选择框，
 * 而 showDirectoryPicker 会强制选择目录。
 */
export async function pickDirectoryImages(): Promise<DirectoryPickResult> {
  const picker = (window as unknown as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) return 'unsupported';

  let handle: FsDirectoryHandle;
  try {
    handle = await picker.call(window);
  } catch (e) {
    return (e as DOMException | undefined)?.name === 'AbortError' ? 'aborted' : 'failed';
  }

  const out: PickedFile[] = [];
  try {
    await walkDirectoryHandle(handle, handle.name, out);
  } catch {
    return 'failed';
  }
  return out;
}

async function walkDirectoryHandle(
  handle: FsDirectoryHandle,
  prefix: string,
  out: PickedFile[],
): Promise<void> {
  for await (const entry of handle.values()) {
    if (shouldSkip(entry.name)) continue;
    const path = `${prefix}/${entry.name}`;
    if (entry.kind === 'directory') {
      await walkDirectoryHandle(entry, path, out);
      continue;
    }
    const file = await entry.getFile();
    if (isImageFile(file)) {
      out.push({ file, relativePath: path });
    }
  }
}

// ============ input / 拖拽 ============

/** 普通文件选择：不额外过滤，保持用户所选内容 */
export function filesFromFileInput(input: HTMLInputElement): PickedFile[] {
  return [...(input.files ?? [])].map((file) => ({ file, relativePath: file.name }));
}

/** 文件夹选择：过滤图片并保留 webkitRelativePath */
export function filesFromFolderInput(input: HTMLInputElement): PickedFile[] {
  return [...(input.files ?? [])]
    .filter((file) => isImageFile(file))
    .map((file) => ({
      file,
      relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
}

interface WebKitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (es: WebKitEntry[]) => void) => void };
}

async function walkEntry(entry: WebKitEntry, out: PickedFile[]): Promise<void> {
  if (shouldSkip(entry.name)) return;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(resolve, () => resolve(null));
    });
    if (file && isImageFile(file)) {
      const rel = entry.fullPath.replace(/^\//, '');
      out.push({ file, relativePath: rel || file.name });
    }
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries 可能需多次调用才能读完
    const entries: WebKitEntry[] = [];
    for (;;) {
      const batch = await new Promise<WebKitEntry[]>((resolve) => {
        reader.readEntries((es) => resolve(es));
      });
      if (batch.length === 0) break;
      entries.push(...batch);
    }
    for (const child of entries) {
      await walkEntry(child, out);
    }
  }
}

/** 拖拽：优先递归目录，回退到普通文件列表 */
export async function filesFromDrop(dataTransfer: DataTransfer | null): Promise<PickedFile[]> {
  if (!dataTransfer) return [];

  const out: PickedFile[] = [];
  const entries: WebKitEntry[] = [];
  for (const item of dataTransfer.items) {
    const entry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => WebKitEntry | null }
    ).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }

  if (entries.length) {
    for (const entry of entries) {
      await walkEntry(entry, out);
    }
    return out;
  }

  for (const file of dataTransfer.files ?? []) {
    if (isImageFile(file)) {
      out.push({ file, relativePath: file.name });
    }
  }
  return out;
}

/** 粘贴：仅接受剪贴板中的图片文件 */
export function filesFromPaste(dataTransfer: DataTransfer | null): PickedFile[] {
  const out: PickedFile[] = [];
  for (const item of dataTransfer?.items ?? []) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (!file) continue;
    const ext = item.type.split('/')[1] ?? 'png';
    out.push({
      file,
      relativePath: `pasted-${Date.now()}.${ext === 'jpeg' ? 'jpg' : ext}`,
    });
  }
  return out;
}
