<template>
  <div class="page">
    <div class="header">
      <h2>图库</h2>
    </div>
    <div class="body">
      <aside class="tree-panel">
        <FolderTree
          :nodes="folders"
          :selected="selectedFolder"
          @select="onFolderSelect"
          @reconcile="onReconcile"
          @delete-folder="onDeleteFolder"
        />
      </aside>
      <main class="grid-panel">
        <div class="toolbar">
          <n-input
            v-model:value="search"
            placeholder="搜索文件名…"
            clearable
            size="small"
            style="width: 240px"
            @keyup.enter="reload"
            @clear="reload"
          />
          <n-button size="small" @click="reload">搜索</n-button>
          <n-button size="small" text :loading="loading" @click="reload">刷新</n-button>
        </div>
        <ImageGrid :images="images" :loading="loading" @copy="onCopy">
          <template #extra="{ image }">
            <n-button size="tiny" text type="error" @click="onDelete(image)">删除</n-button>
          </template>
        </ImageGrid>
        <div class="pager">
          <n-pagination
            v-model:page="page"
            :item-count="total"
            :page-size="pageSize"
            @update:page="loadImages"
          />
        </div>
      </main>
    </div>

    <CopyLinkDialog v-model:show="copyDialogShow" :image="copyTarget" />
    <ReconcileDrawer
      v-model:show="reconcileShow"
      :loading="reconcileLoading"
      :adopting="reconcileAdopting"
      :report="reconcileReport"
      @adopt="onAdopt"
    />
    <DeleteConfirmDialog
      v-model:show="deleteDialogShow"
      :image="deleteTarget"
      :busy="deleting"
      @confirm="confirmDelete"
    />
    <FolderDeleteConfirmDialog
      v-model:show="folderDeleteShow"
      :folder="folderDeleteTarget"
      :busy="startingFolderDelete"
      @confirm="confirmFolderDelete"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { NButton, useMessage } from 'naive-ui';
import FolderTree from '@/components/FolderTree.vue';
import ImageGrid from '@/components/ImageGrid.vue';
import CopyLinkDialog from '@/components/CopyLinkDialog.vue';
import DeleteConfirmDialog from '@/components/DeleteConfirmDialog.vue';
import FolderDeleteConfirmDialog from '@/components/FolderDeleteConfirmDialog.vue';
import ReconcileDrawer from '@/components/ReconcileDrawer.vue';
import { countSubtreeImages } from '@/utils/folderTree';
import { useGallery } from '@/composables/useGallery';
import { useFolderDeletion } from '@/composables/useFolderDeletion';
import { useImageActions } from '@/composables/useImageActions';
import { useReconcile } from '@/composables/useReconcile';

const message = useMessage();

const {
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
} = useGallery();

function refresh(): void {
  void loadImages();
  void loadFolders();
}

const {
  copyDialogShow,
  copyTarget,
  deleteDialogShow,
  deleteTarget,
  deleting,
  openCopy: onCopy,
  openDelete: onDelete,
  confirmDelete,
} = useImageActions(refresh);

const {
  show: reconcileShow,
  loading: reconcileLoading,
  adopting: reconcileAdopting,
  report: reconcileReport,
  open: onReconcile,
  adopt: onAdopt,
} = useReconcile(refresh);

const folderDeletion = useFolderDeletion();
const folderDeleteShow = ref(false);
const folderDeleteTarget = ref<FolderDeleteTarget | null>(null);
const startingFolderDelete = ref(false);
let lastDeletionProcessed = 0;

interface FolderDeleteTarget {
  id: number;
  remotePath: string;
  name: string;
  imageCount: number;
}

function onDeleteFolder(folder: { id: number; remotePath: string; name: string }): void {
  folderDeleteTarget.value = {
    id: folder.id,
    name: folder.name,
    remotePath: folder.remotePath,
    imageCount: countSubtreeImages(folders.value, folder.remotePath),
  };
  folderDeleteShow.value = true;
}

async function confirmFolderDelete(): Promise<void> {
  const folder = folderDeleteTarget.value;
  if (!folder || startingFolderDelete.value) return;

  startingFolderDelete.value = true;
  try {
    await folderDeletion.start(folder.id);
    folderDeleteShow.value = false;
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    startingFolderDelete.value = false;
  }
}

// 删除任务结束后刷新文件夹与图片列表，并退出已被删除的选中文件夹
watch(
  () => folderDeletion.task.value,
  (task) => {
    if (!task) return;
    const processed = task.processedImages + task.failedCount;

    if (task.status === 'running') {
      // 每删除完一张图片就刷新图库，让用户看到图片逐个消失、文件夹计数同步下降
      if (processed !== lastDeletionProcessed) {
        lastDeletionProcessed = processed;
        void loadImages();
        void loadFolders();
      }
      return;
    }

    lastDeletionProcessed = processed;
    if (
      selectedFolder.value !== null &&
      (selectedFolder.value === task.folderPath ||
        selectedFolder.value.startsWith(`${task.folderPath}/`))
    ) {
      selectedFolder.value = null;
    }
    void loadFolders();
    void loadImages();
  },
);

onMounted(async () => {
  await providerStore.load();
  await Promise.all([loadFolders(), loadImages()]);
});
</script>

<style scoped>
.page {
  padding: 24px 32px;
  max-width: 1440px;
  margin: 0 auto;
}

.header h2 {
  margin: 0 0 16px;
  font-size: 20px;
}

.body {
  display: flex;
  gap: 24px;
  align-items: flex-start;
}

.tree-panel {
  width: 220px;
  flex-shrink: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
  max-height: calc(100vh - 140px);
  overflow: auto;
}

.grid-panel {
  flex: 1;
  min-width: 0;
}

.toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.pager {
  margin-top: 20px;
  display: flex;
  justify-content: center;
}
</style>
