<template>
  <div class="page">
    <div class="header">
      <h2>远程同步</h2>
    </div>
    <n-card>
      <div class="sync-row">
        <div>
          <div class="provider-name">{{ providerStore.current?.name ?? '未选择图床' }}</div>
          <div class="hint">
            将图床文件信息同步到本地索引。只修改本地索引，不会删除图床上的文件。
          </div>
        </div>
        <div class="actions">
          <n-button
            type="primary"
            :loading="syncing"
            :disabled="!providerStore.current"
            @click="onSync"
          >
            同步
          </n-button>
          <n-button
            v-if="derivativesEnabled"
            text
            type="primary"
            :disabled="!providerStore.current"
            @click="showRepairModal = true"
          >
            修复历史图片 ›
          </n-button>
        </div>
      </div>

      <div class="action-notes">
        <div>
          <strong>同步</strong>对比远程文件与本地索引：新文件入库、远程消失的移除本地记录，
          并按当前图床配置自动修复失效链接。
        </div>
        <div v-if="derivativesEnabled">
          <strong>修复历史图片</strong>为缺失的预览图和原图 WebP / AVIF 变体补齐文件，
          适合同步进来的外部图片。补齐进度在右下角显示。
        </div>
        <div v-else>
          当前图床已关闭派生文件，不会生成预览图与 WebP / AVIF 变体，修复功能不可用。
        </div>
      </div>

      <n-alert
        v-if="lastResult"
        :type="lastResult.status !== 'completed' ? 'error' : lastResult.warning ? 'warning' : 'success'"
        :bordered="false"
        style="margin-top: 16px"
      >
        同步{{ lastResult.status === 'completed' ? '完成' : '失败' }}：
        新增 {{ lastResult.added }}，更新 {{ lastResult.updated }}，移除 {{ lastResult.removed }}
        <template v-if="lastResult.warning">。{{ lastResult.warning }}</template>
        <template v-if="lastResult.error">。{{ lastResult.error }}</template>
      </n-alert>
    </n-card>

    <h3 class="log-title">同步日志</h3>
    <n-table :bordered="false" size="small" :single-line="false">
      <thead>
        <tr>
          <th>时间</th>
          <th>状态</th>
          <th>新增</th>
          <th>更新</th>
          <th>移除</th>
          <th>错误 / 提示</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="log in logs" :key="log.id">
          <td>{{ formatTime(log.started_at) }}</td>
          <td>
            <n-tag
              size="small"
              :type="log.status === 'completed' ? 'success' : log.status === 'failed' ? 'error' : 'info'"
            >
              {{ statusText(log.status) }}
            </n-tag>
          </td>
          <td>{{ log.objects_added }}</td>
          <td>{{ log.objects_updated }}</td>
          <td>{{ log.objects_removed }}</td>
          <td :class="log.error_message ? 'err' : log.warning_message ? 'warn' : 'muted'">
            {{ log.error_message ?? log.warning_message ?? '—' }}
          </td>
        </tr>
        <tr v-if="logs.length === 0">
          <td colspan="6" class="empty-cell">暂无同步记录</td>
        </tr>
      </tbody>
    </n-table>

    <ImageRepairModal
      v-model:show="showRepairModal"
      :provider-config-id="providerStore.current?.id ?? null"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { syncApi } from '@/api';
import type { SyncLogRecord, SyncResult } from '@/api/types';
import { useProviderStore } from '@/stores/provider';
import ImageRepairModal from '@/components/ImageRepairModal.vue';

const providerStore = useProviderStore();
const message = useMessage();

const syncing = ref(false);
const showRepairModal = ref(false);
const logs = ref<SyncLogRecord[]>([]);
const lastResult = ref<SyncResult | null>(null);

// 派生文件关闭时，修复入口与说明一并隐藏，避免用户触发注定失败的任务
const derivativesEnabled = computed(
  () => providerStore.current?.settings?.generateDerivatives !== false,
);

async function loadLogs(): Promise<void> {
  const id = providerStore.current?.id;
  if (!id) return;
  try {
    logs.value = await syncApi.logs(id);
  } catch (e) {
    message.error((e as Error).message);
  }
}

async function onSync(): Promise<void> {
  const id = providerStore.current?.id;
  if (!id) return;
  syncing.value = true;
  lastResult.value = null;
  try {
    const result = await syncApi.sync(id);
    lastResult.value = result;
    if (result.status !== 'completed') {
      message.error(result.error ?? '同步失败');
    } else if (result.warning) {
      message.warning('同步完成，已跳过移除本地记录');
    } else {
      message.success('同步完成');
    }
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    syncing.value = false;
    void loadLogs();
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false });
}

function statusText(s: string): string {
  if (s === 'completed') return '完成';
  if (s === 'failed') return '失败';
  return '进行中';
}

watch(
  () => providerStore.current?.id,
  () => {
    lastResult.value = null;
    void loadLogs();
  },
);

// 切换图床或关闭派生文件时，收起可能仍打开的修复弹窗
watch(derivativesEnabled, (enabled) => {
  if (!enabled) showRepairModal.value = false;
});

onMounted(async () => {
  await providerStore.load();
  await loadLogs();
});
</script>

<style scoped>
.page {
  padding: 24px 32px;
  max-width: 1120px;
  margin: 0 auto;
}

.header h2 {
  margin: 0 0 16px;
  font-size: 20px;
}

.sync-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
}

.provider-name {
  font-weight: 600;
  margin-bottom: 4px;
}

.hint {
  font-size: 13px;
  color: var(--text-3);
}

.actions {
  display: flex;
  gap: 16px;
  align-items: center;
  flex-wrap: wrap;
}

.action-notes {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
}

.action-notes strong {
  color: var(--text-1);
  margin-right: 6px;
}

.log-title {
  margin: 24px 0 12px;
  font-size: 15px;
}

.err {
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--danger);
  font-size: 12px;
}

.warn {
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--warning);
  font-size: 12px;
}

.muted {
  color: var(--text-3);
  font-size: 12px;
}

.empty-cell {
  text-align: center;
  color: var(--text-3);
}
</style>
