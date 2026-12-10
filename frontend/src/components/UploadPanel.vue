<template>
  <div v-if="items.length" class="panel">
    <div class="panel-header">
      <div class="title">
        <span>上传队列（{{ items.length }}）</span>
        <span class="summary">
          已完成 {{ finishedCount }}/{{ items.length }}
          <template v-if="failedCount"> · {{ failedCount }} 个失败</template>
          · {{ overallPercent }}%
        </span>
      </div>
      <div class="actions">
        <n-button size="tiny" text @click="$emit('clearDone')">清除已完成</n-button>
        <n-button size="tiny" text @click="$emit('clearAll')">清空</n-button>
      </div>
    </div>

    <n-progress
      v-if="items.length"
      class="overall"
      type="line"
      :percentage="overallPercent"
      :show-indicator="false"
      :height="4"
    />

    <n-alert v-if="activeCount > 0" type="warning" :bordered="false" class="leave-tip">
      正在上传 {{ activeCount }} 个文件：切换页面不会中断上传，但请勿关闭应用或刷新页面，否则上传会中断。
    </n-alert>

    <n-scrollbar style="max-height: 360px">
      <div v-for="item in items" :key="item.key" class="row">
        <div class="name" :title="item.relativePath">{{ item.relativePath }}</div>
        <div class="status">
          <template v-if="item.status === 'uploading' || item.status === 'compressing'">
            <n-tag size="small" :type="item.status === 'compressing' ? 'warning' : 'info'">
              {{ item.status === 'compressing' ? '处理中' : '上传中' }}
            </n-tag>
            <n-progress
              class="row-progress"
              type="line"
              :percentage="item.progress"
              :height="6"
            />
          </template>
          <template v-else-if="item.status === 'dedup_hit'">
            <n-tag size="small" type="info">秒传</n-tag>
            <div class="dedup-links">
              <n-tooltip trigger="hover">
                <template #trigger>
                  <n-button
                    v-if="item.dedupOriginalUrl"
                    size="tiny"
                    text
                    type="primary"
                    @click="copy(item.dedupOriginalUrl!)"
                  >复制原图</n-button>
                </template>
                {{ item.dedupOriginalUrl }}
              </n-tooltip>
              <n-tooltip v-if="item.dedupPreviewUrl && item.dedupPreviewUrl !== item.dedupOriginalUrl" trigger="hover">
                <template #trigger>
                  <n-button
                    size="tiny"
                    text
                    type="primary"
                    @click="copy(item.dedupPreviewUrl!)"
                  >复制预览</n-button>
                </template>
                {{ item.dedupPreviewUrl }}
              </n-tooltip>
            </div>
          </template>
          <n-tag v-else-if="item.status === 'done'" size="small" type="success">完成</n-tag>
          <n-tag v-else-if="item.status === 'skipped'" size="small" type="warning">已跳过</n-tag>
          <div v-else-if="item.status === 'failed'" class="failed">
            <n-tooltip>
              <template #trigger>
                <n-tag size="small" type="error">失败</n-tag>
              </template>
              {{ item.error }}
            </n-tooltip>
            <n-button size="tiny" text type="primary" @click="$emit('retry', [item])">重试</n-button>
          </div>
          <n-tag v-else size="small">等待上传</n-tag>
        </div>
      </div>
    </n-scrollbar>
    <div v-if="failedCount > 0" class="panel-footer">
      <n-button size="small" @click="retryFailed">重试全部失败（{{ failedCount }}）</n-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useMessage } from 'naive-ui';
import type { UploadItem } from '@/composables/useUploader';

const props = defineProps<{
  items: UploadItem[];
}>();

const emit = defineEmits<{
  retry: [items: UploadItem[]];
  clearDone: [];
  clearAll: [];
}>();

const message = useMessage();

const ACTIVE = new Set<UploadItem['status']>(['pending', 'compressing', 'uploading']);

const activeCount = computed(() => props.items.filter((i) => ACTIVE.has(i.status)).length);
const failedCount = computed(() => props.items.filter((i) => i.status === 'failed').length);
const finishedCount = computed(
  () =>
    props.items.filter(
      (i) => i.status === 'done' || i.status === 'dedup_hit' || i.status === 'skipped',
    ).length,
);
const overallPercent = computed(() => {
  if (!props.items.length) return 0;
  const sum = props.items.reduce((total, i) => total + (i.progress || 0), 0);
  return Math.round(sum / props.items.length);
});

function copy(url: string): void {
  void navigator.clipboard.writeText(url).then(
    () => message.success('已复制'),
    () => message.error('复制失败，请手动选择文本复制'),
  );
}

function retryFailed(): void {
  emit('retry', props.items.filter((i) => i.status === 'failed'));
}
</script>

<style scoped>
.panel {
  margin-top: 24px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
}

.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 10px 16px;
  font-size: 13px;
  font-weight: 600;
}

.title {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
}

.summary {
  font-weight: 400;
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
}

.actions {
  display: flex;
  gap: 12px;
  flex-shrink: 0;
}

.overall {
  padding: 0 16px 10px;
}

.leave-tip {
  margin: 0 16px 8px;
}

.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border);
}

.row:last-child {
  border-bottom: none;
}

.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.status {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.row-progress {
  width: 140px;
}

.dedup-links {
  display: flex;
  gap: 2px;
  align-items: center;
}

.failed {
  display: flex;
  align-items: center;
  gap: 8px;
}

.panel-footer {
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  text-align: right;
}
</style>
