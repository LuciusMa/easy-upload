<template>
  <div class="page">
    <div class="header">
      <h2>上传图片</h2>
      <span v-if="providerStore.current" class="provider-tag">
        当前图床：{{ providerStore.current.name }}
      </span>
    </div>
    <n-alert v-if="!providerStore.current" type="warning" :bordered="false" style="margin-bottom: 16px">
      没有可用的图床配置，请先到 <router-link to="/settings">设置</router-link> 中添加。
    </n-alert>
    <DropZone @files="onFiles" />
    <UploadPanel
      :items="uploader.items"
      @retry="uploader.retry"
      @clear-done="uploader.clearDone"
      @clear-all="uploader.clearAll"
    />
  </div>
</template>

<script setup lang="ts">
import { useMessage } from 'naive-ui';
import DropZone from '@/components/DropZone.vue';
import type { PickedFile } from '@/utils/folderDrop';
import UploadPanel from '@/components/UploadPanel.vue';
import { useUploader } from '@/composables/useUploader';
import { useProviderStore } from '@/stores/provider';

const providerStore = useProviderStore();
const message = useMessage();

const uploader = useUploader(() => providerStore.current?.id ?? null);

function onFiles(files: PickedFile[]): void {
  try {
    const { added, skipped } = uploader.addFiles(files);
    if (skipped > 0) {
      message.warning(`有 ${skipped} 个文件正在上传中，已忽略重复添加`);
    }
    if (added > 0 && files.some((f) => f.relativePath.startsWith('pasted-'))) {
      message.success(`已接收 ${files.length} 张粘贴的图片`);
    }
  } catch (e) {
    message.warning((e as Error).message);
  }
}
</script>

<style scoped>
.page {
  padding: 24px 32px;
  max-width: 1120px;
  margin: 0 auto;
}

.header {
  display: flex;
  align-items: baseline;
  gap: 16px;
  margin-bottom: 16px;
}

.header h2 {
  margin: 0;
  font-size: 20px;
}

.provider-tag {
  font-size: 13px;
  color: var(--text-3);
}
</style>
