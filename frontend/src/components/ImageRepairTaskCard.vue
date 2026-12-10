<template>
  <div v-if="task" class="task-card" data-testid="image-repair-task-card">
    <div class="head">
      <span class="title">{{ title }}</span>
      <n-button v-if="task.status !== 'running'" text size="tiny" @click="$emit('dismiss')">
        关闭
      </n-button>
    </div>

    <template v-if="task.status === 'running'">
      <n-progress type="line" :percentage="percent" :height="6" :show-indicator="false" />
      <div class="stats">
        <span>已处理 {{ task.processedImages }}/{{ task.totalImages }} 张</span>
        <span v-if="task.failedCount > 0" class="failed">{{ task.failedCount }} 张失败</span>
      </div>
      <div class="current" :title="task.currentName ?? ''">
        正在处理：{{ task.currentName ?? '准备中…' }}
      </div>
      <div class="hint">请勿关闭应用或刷新页面，否则进度会丢失。</div>
    </template>

    <template v-else-if="task.status === 'completed'">
      <div :class="['result', task.failedCount === 0 ? 'success' : 'warn']">
        更新 {{ task.updatedImages }} 张，跳过 {{ task.skippedImages }} 张
        <template v-if="task.failedCount > 0">，{{ task.failedCount }} 张失败</template>
      </div>
      <div v-if="task.failedImageDetails[0]" class="reason">
        {{ task.failedImageDetails[0].name }}：{{ task.failedImageDetails[0].error }}
      </div>
    </template>

    <div v-else class="result error">修复失败：{{ task.error }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NProgress } from 'naive-ui';
import type { RepairTask } from '@/api/types';

const props = defineProps<{
  task: RepairTask | null;
}>();

defineEmits<{
  dismiss: [];
}>();

const title = computed(() =>
  props.task?.status === 'running'
    ? '正在修复图片派生文件'
    : props.task?.status === 'completed'
      ? '派生文件修复完成'
      : '派生文件修复失败',
);

const percent = computed(() => {
  const task = props.task;
  if (!task) return 0;
  if (task.totalImages === 0) return task.status === 'running' ? 0 : 100;
  return Math.round((task.processedImages / task.totalImages) * 100);
});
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

.result {
  line-height: 1.6;
}

.result.success {
  color: var(--success);
}

.result.warn {
  color: var(--warning);
}

.result.error {
  color: var(--danger);
  word-break: break-all;
}

.reason {
  margin-top: 4px;
  color: var(--text-3);
  font-size: 12px;
  word-break: break-all;
}
</style>
