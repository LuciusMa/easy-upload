<template>
  <n-drawer :show="show" :width="640" @update:show="emit('update:show', $event)">
    <n-drawer-content title="对账结果" closable>
      <n-spin :show="loading">
        <n-empty
          v-if="!loading && !report"
          description="右键文件夹或「全部图片」开始对账"
          style="padding: 60px 0"
        />

        <template v-else-if="report">
          <div class="summary">
            <span class="meta">
              扫描 {{ report.scannedObjects }} 个对象 / {{ report.assetCount }} 条记录
            </span>
            <div class="counts">
              <n-tag
                v-for="kind in DIFF_KINDS"
                :key="kind"
                size="small"
                :type="report.counts[kind] > 0 ? KIND_TAG[kind] : 'default'"
                :bordered="false"
              >
                {{ KIND_LABEL[kind] }} {{ report.counts[kind] }}
              </n-tag>
            </div>
          </div>

          <div v-if="report.counts.legacy_variant > 0" class="actions">
            <n-button
              data-testid="adopt-legacy-button"
              size="small"
              type="primary"
              :loading="adopting"
              @click="emit('adopt')"
            >
              纳入明细
            </n-button>
            <span class="hint">将远端仍存在的旧变种写入明细，不修改远端文件</span>
          </div>

          <n-alert
            v-if="totalDiffs === 0"
            type="success"
            :bordered="false"
            style="margin-top: 12px"
          >
            未发现差异，本地索引与远端一致。
          </n-alert>

          <div v-for="scope in scopesWithItems" :key="scope.folderPath" class="scope">
            <div class="scope-title">{{ scope.folderPath || '（根目录）' }}</div>
            <div v-for="item in scope.items" :key="`${item.kind}:${item.key}`" class="item">
              <n-tag size="tiny" :type="KIND_TAG[item.kind]" :bordered="false">
                {{ KIND_LABEL[item.kind] }}
              </n-tag>
              <div class="item-main">
                <div class="key">{{ item.key }}</div>
                <div class="note">
                  <span v-if="item.note">{{ item.note }}</span>
                  <span v-if="item.size !== undefined"> · 远端 {{ formatSize(item.size) }}</span>
                  <span v-if="item.expectedSize !== undefined">
                    · 记录 {{ formatSize(item.expectedSize) }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </n-spin>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { DiffKind, ReconcileReport } from '@/api/types';
import { formatSize } from '@/utils/format';

const props = defineProps<{
  show: boolean;
  loading: boolean;
  adopting: boolean;
  report: ReconcileReport | null;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
  adopt: [];
}>();

const DIFF_KINDS: DiffKind[] = [
  'missing',
  'size_mismatch',
  'legacy_variant',
  'orphan',
  'foreign_original',
];

const KIND_LABEL: Record<DiffKind, string> = {
  missing: '缺失',
  size_mismatch: '体积不一致',
  legacy_variant: '疑似历史派生',
  orphan: '孤儿对象',
  foreign_original: '外来原图',
};

const KIND_TAG: Record<DiffKind, 'error' | 'warning' | 'info' | 'default'> = {
  missing: 'error',
  size_mismatch: 'warning',
  legacy_variant: 'info',
  orphan: 'warning',
  foreign_original: 'info',
};

const totalDiffs = computed(() =>
  props.report ? DIFF_KINDS.reduce((sum, k) => sum + props.report!.counts[k], 0) : 0,
);

const scopesWithItems = computed(() =>
  (props.report?.scopes ?? []).filter((s) => s.items.length > 0),
);
</script>

<style scoped>
.summary {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.meta {
  color: var(--text-2);
  font-size: 13px;
}

.counts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
}

.hint {
  color: var(--text-3);
  font-size: 12px;
}

.scope {
  margin-top: 20px;
}

.scope-title {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
}

.item {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 6px 0;
}

.item-main {
  min-width: 0;
}

.key {
  font-size: 12px;
  word-break: break-all;
}

.note {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 2px;
}
</style>
