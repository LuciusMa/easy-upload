<template>
  <n-modal
    :show="show"
    preset="card"
    title="修复历史图片"
    :style="{ width: '480px', maxWidth: '92vw' }"
    content-style="max-height: 80vh; overflow-y: auto"
    @update:show="onUpdateShow"
  >
    <n-spin :show="loading">
      <p class="desc">
        为同步进来的历史图片补齐缺失的派生文件。只补齐缺失项，不会删除任何文件。
      </p>
      <div class="summary">
        共 {{ summary?.total ?? 0 }} 张图片，缺预览 {{ summary?.missingPreview ?? 0 }} 张，
        缺原图变体 {{ summary?.missingVariants ?? 0 }} 张。
      </div>

      <div class="options">
        <n-checkbox v-model:checked="form.preview">补齐预览图（WebP + AVIF）</n-checkbox>
        <n-checkbox v-model:checked="form.variants">补齐原图变体（WebP + AVIF）</n-checkbox>
        <n-checkbox v-model:checked="form.force">全部重新生成（忽略已有文件）</n-checkbox>
      </div>
    </n-spin>

    <template #footer>
      <div class="footer">
        <n-button @click="onUpdateShow(false)">取消</n-button>
        <n-button type="primary" :loading="starting" @click="onSubmit">开始修复</n-button>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { NButton, NCheckbox, NModal, NSpin, useMessage } from 'naive-ui';
import { imageApi } from '@/api';
import type { RepairSummary } from '@/api/types';
import { useImageRepair } from '@/composables/useImageRepair';

const props = defineProps<{
  show: boolean;
  providerConfigId: number | null;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
  started: [];
}>();

const message = useMessage();
const repair = useImageRepair();

const loading = ref(false);
const starting = ref(false);
const summary = ref<RepairSummary | null>(null);
const form = reactive({ preview: true, variants: true, force: false });

function onUpdateShow(value: boolean): void {
  emit('update:show', value);
}

async function loadSummary(): Promise<void> {
  const id = props.providerConfigId;
  if (!id) {
    summary.value = null;
    return;
  }
  loading.value = true;
  try {
    summary.value = await imageApi.repairSummary(id);
  } catch (e) {
    summary.value = null;
    message.error((e as Error).message);
  } finally {
    loading.value = false;
  }
}

async function onSubmit(): Promise<void> {
  const id = props.providerConfigId;
  if (!id) return;
  if (!form.preview && !form.variants) {
    message.warning('至少选择一项修复内容');
    return;
  }
  starting.value = true;
  try {
    await repair.start(id, {
      preview: form.preview,
      variants: form.variants,
      force: form.force,
    });
    message.success('修复任务已创建，进度见右下角');
    emit('started');
    emit('update:show', false);
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    starting.value = false;
  }
}

watch(
  () => props.show,
  (visible) => {
    if (visible) {
      form.preview = true;
      form.variants = true;
      form.force = false;
      void loadSummary();
    }
  },
);
</script>

<style scoped>
.desc {
  margin: 0 0 8px;
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.6;
}

.summary {
  margin-bottom: 12px;
  padding: 8px 10px;
  background: var(--bg-subtle);
  border-radius: 6px;
  color: var(--text-1);
  font-size: 13px;
}

.options {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
