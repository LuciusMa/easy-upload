<template>
  <n-modal
    :show="show"
    preset="card"
    title="删除文件夹"
    :style="{ width: '560px', maxWidth: '92vw' }"
    content-style="max-height: 80vh; overflow-y: auto"
    :mask-closable="!busy"
    :close-on-esc="!busy"
    @update:show="onShowChange"
  >
    <div v-if="folder" class="delete-body">
      <p class="warn">
        文件夹及其子文件夹内的图片将从图床物理删除，原链接立即失效且无法恢复。
        请确认没有页面或客户仍在使用这些地址。
      </p>

      <div class="folder-row">
        <div class="folder-name">{{ folder.name }}</div>
        <div class="folder-path">{{ folder.remotePath }}</div>
        <div class="folder-count">预计 {{ folder.imageCount }} 张图片（含子文件夹）</div>
      </div>

      <p class="hint">删除开始后可在页面右下角查看实时进度。</p>

      <p class="confirm-hint">
        请输入 <b>确认删除</b> 以继续：
      </p>
      <n-input
        v-model:value="confirmText"
        placeholder="确认删除"
        :disabled="busy"
        data-testid="folder-delete-confirm-input"
        @keyup.enter="onConfirm"
      />
    </div>

    <template #footer>
      <div class="footer">
        <n-button :disabled="busy" @click="close">取消</n-button>
        <n-button
          type="error"
          :disabled="!canConfirm"
          :loading="busy"
          data-testid="folder-delete-confirm-button"
          @click="onConfirm"
        >
          删除
        </n-button>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NInput, NModal } from 'naive-ui';

interface FolderDeleteTarget {
  id: number;
  name: string;
  remotePath: string;
  imageCount: number;
}

const props = withDefaults(
  defineProps<{
    show: boolean;
    folder: FolderDeleteTarget | null;
    busy?: boolean;
  }>(),
  { busy: false },
);

const emit = defineEmits<{
  'update:show': [value: boolean];
  confirm: [];
}>();

const confirmText = ref('');
const canConfirm = computed(() => confirmText.value === '确认删除' && !props.busy);

watch(
  () => props.show,
  (show) => {
    if (show) confirmText.value = '';
  },
);

function onShowChange(value: boolean): void {
  if (props.busy) return;
  emit('update:show', value);
}

function close(): void {
  if (props.busy) return;
  emit('update:show', false);
}

function onConfirm(): void {
  if (!canConfirm.value) return;
  emit('confirm');
}
</script>

<style scoped>
.delete-body {
  font-size: 14px;
}

.warn {
  margin: 0 0 16px;
  padding: 10px 12px;
  border-radius: 6px;
  background: #fff4f4;
  color: var(--danger);
  line-height: 1.6;
}

.folder-row {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-subtle);
  margin-bottom: 12px;
}

.folder-name {
  font-weight: 600;
}

.folder-path {
  margin-top: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--text-2);
  word-break: break-all;
}

.folder-count {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-3);
}

.hint {
  margin: 0 0 16px;
  font-size: 12px;
  color: var(--text-3);
}

.confirm-hint {
  margin: 0 0 8px;
  color: var(--text-2);
}

.footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
