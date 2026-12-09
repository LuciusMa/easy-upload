import { ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { folderApi, imageApi } from '@/api';
import type { FolderTreeNode, ImageRecord } from '@/api/types';
import { useProviderStore } from '@/stores/provider';

/**
 * 图库列表状态：文件夹树、图片分页、搜索与当前选中文件夹。
 * 只负责数据加载，删除/对账等交互仍留在视图层。
 */
export function useGallery() {
  const providerStore = useProviderStore();
  const message = useMessage();

  const folders = ref<FolderTreeNode[]>([]);
  const images = ref<ImageRecord[]>([]);
  const loading = ref(false);
  const search = ref('');
  const selectedFolder = ref<string | null>(null);
  const page = ref(1);
  const pageSize = 48;
  const total = ref(0);

  async function loadFolders(): Promise<void> {
    const id = providerStore.current?.id;
    if (!id) return;
    try {
      folders.value = await folderApi.tree(id);
    } catch (e) {
      message.error((e as Error).message);
    }
  }

  async function loadImages(): Promise<void> {
    const id = providerStore.current?.id;
    if (!id) return;
    loading.value = true;
    try {
      const result = await imageApi.list({
        providerConfigId: id,
        ...(selectedFolder.value ? { folderPath: selectedFolder.value } : {}),
        ...(search.value ? { search: search.value } : {}),
        page: page.value,
        pageSize,
      });
      images.value = result.items;
      total.value = result.total;
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      loading.value = false;
    }
  }

  function reload(): void {
    page.value = 1;
    void loadImages();
  }

  function onFolderSelect(path: string | null): void {
    selectedFolder.value = path;
    reload();
  }

  // 切换图床后清空选中文件夹并重新加载
  watch(
    () => providerStore.current?.id,
    () => {
      selectedFolder.value = null;
      void loadFolders();
      reload();
    },
  );

  return {
    providerStore,
    folders,
    images,
    loading,
    search,
    selectedFolder,
    page,
    pageSize,
    total,
    loadFolders,
    loadImages,
    reload,
    onFolderSelect,
  };
}
