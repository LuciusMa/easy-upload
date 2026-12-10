<template>
  <div class="task-card" data-testid="upload-task-card">
    <div class="head">
      <span class="title">上传队列（{{ summary.total }}）</span>
      <n-button text size="tiny" @click="$emit('open')">查看队列</n-button>
    </div>

    <n-progress type="line" :percentage="summary.percent" :height="6" :show-indicator="false" />
    <div class="stats">
      <span>已完成 {{ summary.finished }}/{{ summary.total }} · {{ summary.percent }}%</span>
      <span v-if="summary.failed > 0" class="failed">{{ summary.failed }} 个失败</span>
    </div>

    <div v-if="summary.active > 0" class="current" :title="currentName ?? ''">
      {{ currentName ? `正在上传：${currentName}` : `正在上传 ${summary.active} 个文件` }}
    </div>
    <div class="hint">
      {{ summary.active > 0 ? '切换页面不会中断上传，请勿关闭应用。' : '有文件上传失败，请返回上传页查看并重试。' }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { NButton, NProgress } from 'naive-ui';
import type { UploadSummary } from '@/composables/useUploader';

defineProps<{
  summary: UploadSummary;
  currentName?: string | null;
}>();

defineEmits<{
  open: [];
}>();
</script>

<style scoped>
.task-card {
  width: 340px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  font-size: 13px;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.title {
  font-weight: 600;
}

.stats {
  display: flex;
  justify-content: space-between;
  margin: 8px 0 4px;
  color: var(--text-2);
}

.failed {
  color: var(--danger);
}

.current {
  margin-bottom: 6px;
  color: var(--text-3);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  color: var(--text-3);
  font-size: 12px;
}
</style>
