<template>
  <n-modal
    :show="show"
    preset="card"
    title="删除图片"
    :style="{ width: '600px', maxWidth: '92vw' }"
    content-style="max-height: 80vh; overflow-y: auto"
    :mask-closable="!busy"
    :close-on-esc="!busy"
    @update:show="onShowChange"
  >
    <div v-if="image" class="delete-body">
      <p class="warn">
        以下文件将从图床物理删除，原链接立即失效且无法恢复。请确认没有页面或客户仍在使用这些地址。
      </p>

      <div class="image-row">
        <img
          v-if="image.preview_url || image.original_url"
          :src="image.preview_url ?? image.original_url"
          class="thumb"
          alt=""
        />
        <div class="image-meta">
          <div class="name" :title="image.original_name">{{ image.original_name }}</div>
          <div class="sub">图床 ID：{{ image.provider_config_id }}</div>
        </div>
      </div>

      <div class="files">
        <div class="files-title">将删除 {{ targets.length }} 个文件</div>
        <ul>
          <li v-for="key in targets" :key="key">{{ key }}</li>
        </ul>
      </div>

      <p class="confirm-hint">
        请输入 <b>确认删除</b> 以继续：
      </p>
      <n-input
        v-model:value="confirmText"
        placeholder="确认删除"
        :disabled="busy"
        data-testid="delete-confirm-input"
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
          data-testid="delete-confirm-button"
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
import type { ImageRecord } from '@/api/types';
import { collectDeleteTargetKeys } from '@/utils/deleteTargets';

const props = withDefaults(
  defineProps<{
    show: boolean;
    image: ImageRecord | null;
    busy?: boolean;
  }>(),
  { busy: false },
);

const emit = defineEmits<{
  'update:show': [value: boolean];
  confirm: [];
}>();

const confirmText = ref('');

const targets = computed<string[]>(() =>
  props.image ? collectDeleteTargetKeys(props.image) : [],
);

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

.image-row {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 16px;
}

.thumb {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
}

.image-meta {
  min-width: 0;
}

.name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sub {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-3);
}

.files {
  margin-bottom: 16px;
}

.files-title {
  font-weight: 600;
  margin-bottom: 6px;
}

.files ul {
  margin: 0;
  padding-left: 18px;
  max-height: 180px;
  overflow: auto;
  color: var(--text-2);
}

.files li {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.8;
  word-break: break-all;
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
