<template>
  <div class="page">
    <div class="header">
      <h2>残留清理</h2>
      <span class="hint">
        图片已从图库删除，但这些文件还留在图床上。清理后不可恢复。
      </span>
    </div>

    <div class="toolbar">
      <n-button size="small" :loading="loading" @click="load">刷新</n-button>
      <n-button
        size="small"
        type="error"
        :disabled="items.length === 0"
        :loading="retryingAll"
        @click="retryAll"
      >
        全部重试
      </n-button>
    </div>

    <n-empty
      v-if="!loading && items.length === 0"
      description="没有待清理的残留文件"
      style="padding: 60px 0"
    />

    <table v-else class="table">
      <thead>
        <tr>
          <th>原图</th>
          <th>残留文件</th>
          <th>类型</th>
          <th>错误</th>
          <th>尝试</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in items" :key="item.id">
          <td class="name" :title="item.original_name">{{ item.original_name }}</td>
          <td class="key" :title="item.remote_key">{{ item.remote_key }}</td>
          <td>{{ typeLabel(item.file_type) }}</td>
          <td class="error" :title="item.error_message ?? ''">
            {{ item.error_message || '-' }}
          </td>
          <td>{{ item.attempts }}</td>
          <td>
            <n-button
              size="tiny"
              text
              type="primary"
              :loading="retryingId === item.id"
              @click="retryOne(item)"
            >
              重试
            </n-button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { NButton, NEmpty, useMessage } from 'naive-ui';
import { residualApi } from '@/api';
import type { DeletionFileType, DeletionResidualRecord } from '@/api/types';
import { useProviderStore } from '@/stores/provider';

const providerStore = useProviderStore();
const message = useMessage();

const items = ref<DeletionResidualRecord[]>([]);
const loading = ref(false);
const retryingAll = ref(false);
const retryingId = ref<number | null>(null);

const TYPE_LABELS: Record<DeletionFileType, string> = {
  original_variant_webp: '原图 WebP 变体',
  original_variant_avif: '原图 AVIF 变体',
  preview: '预览图',
  preview_variant_avif: '预览 AVIF 变体',
};

function typeLabel(type: DeletionFileType): string {
  return TYPE_LABELS[type] ?? type;
}

async function load(): Promise<void> {
  const id = providerStore.current?.id;
  if (!id) {
    items.value = [];
    return;
  }
  loading.value = true;
  try {
    const result = await residualApi.list({
      providerConfigId: id,
      status: 'pending',
      page: 1,
      pageSize: 200,
    });
    items.value = result.items;
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    loading.value = false;
  }
}

async function retryOne(item: DeletionResidualRecord): Promise<void> {
  const id = providerStore.current?.id;
  if (!id || retryingId.value !== null) return;
  retryingId.value = item.id;
  try {
    const results = await residualApi.retry(id, [item.id]);
    const failed = results.filter((r) => r.status === 'failed');
    if (failed.length > 0) {
      message.error(`清理失败：${failed[0]!.error ?? '未知错误'}`);
    } else {
      message.success('已清理');
    }
    await load();
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    retryingId.value = null;
  }
}

async function retryAll(): Promise<void> {
  const id = providerStore.current?.id;
  if (!id || retryingAll.value) return;
  retryingAll.value = true;
  try {
    const results = await residualApi.retry(id);
    const failed = results.filter((r) => r.status === 'failed');
    if (failed.length > 0) {
      message.warning(`已清理 ${results.length - failed.length} 个，失败 ${failed.length} 个`);
    } else {
      message.success(`已清理 ${results.length} 个残留文件`);
    }
    await load();
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    retryingAll.value = false;
  }
}

watch(
  () => providerStore.current?.id,
  () => {
    void load();
  },
);

onMounted(async () => {
  await providerStore.load();
  await load();
});
</script>

<style scoped>
.page {
  padding: 24px 32px;
  max-width: 1120px;
  margin: 0 auto;
}

.header {
  margin-bottom: 16px;
}

.header h2 {
  margin: 0;
  font-size: 20px;
  display: inline-block;
}

.hint {
  margin-left: 12px;
  font-size: 13px;
  color: var(--text-3);
}

.toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.table th,
.table td {
  border-bottom: 1px solid var(--border);
  padding: 10px 12px;
  text-align: left;
  vertical-align: top;
}

.table th {
  background: var(--bg-subtle);
  font-weight: 600;
  color: var(--text-2);
}

.name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.key {
  max-width: 320px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  word-break: break-all;
}

.error {
  max-width: 260px;
  color: var(--danger);
  word-break: break-all;
}
</style>
