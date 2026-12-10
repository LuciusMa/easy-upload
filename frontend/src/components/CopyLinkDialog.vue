<template>
  <n-modal
    :show="show"
    preset="card"
    title="复制链接"
    :style="{ width: '680px', maxWidth: '92vw' }"
    content-style="max-height: 80vh; overflow-y: auto"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <div v-if="image" class="link-list">
      <div v-if="notice" class="notice">
        <n-alert type="info" :show-icon="false" style="font-size: 12px">
          {{ notice }}
        </n-alert>
      </div>

      <template v-for="section in sections" :key="section.title">
        <div class="section">{{ section.title }}</div>
        <div
          v-for="entry in section.rows"
          :key="entry.label"
          class="link-row"
          :class="{ unavailable: entry.disabled }"
        >
          <span class="label-text" :title="entry.label">{{ entry.label }}</span>
          <n-input :value="entry.value" readonly size="small" :disabled="entry.disabled" />
          <div class="status">
            <n-tooltip v-if="entry.statusText" trigger="hover" placement="top">
              <template #trigger>
                <n-icon :size="16" :color="entry.statusColor" :aria-label="entry.statusText">
                  <svg v-if="entry.icon === 'check'" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5" />
                    <path
                      d="M4.8 8.1l2.1 2.1 4.3-4.5"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                  <svg
                    v-else-if="entry.icon === 'loading'"
                    viewBox="0 0 16 16"
                    fill="none"
                    class="status-spin"
                  >
                    <circle
                      cx="8"
                      cy="8"
                      r="6"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-dasharray="27 11"
                    />
                  </svg>
                  <svg v-else-if="entry.icon === 'minus'" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5" />
                    <path
                      d="M5 8h6"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                    />
                  </svg>
                  <svg v-else viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5" />
                    <path
                      d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                    />
                  </svg>
                </n-icon>
              </template>
              {{ entry.statusText }}
            </n-tooltip>
          </div>
          <n-button size="small" :disabled="entry.disabled" @click="copy(entry.value)">复制</n-button>
        </div>
      </template>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { useMessage } from 'naive-ui';
import type { ImageRecord, VariantFormat, VariantRole } from '@/api/types';
import { variantEntry } from '@/utils/variants';

const props = defineProps<{
  show: boolean;
  image: ImageRecord | null;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
}>();

const message = useMessage();

type IconKind = 'check' | 'minus' | 'cross' | 'loading';
type StatusKind = 'done' | 'ok' | 'skipped' | 'failed' | 'broken' | 'checking';

interface LinkRow {
  label: string;
  value: string;
  statusText?: string;
  statusColor?: string;
  icon?: IconKind;
  disabled?: boolean;
}

const STATUS_META: Record<StatusKind, { text: string; color: string; icon: IconKind }> = {
  done: { text: '已生成', color: '#18a058', icon: 'check' },
  ok: { text: '链接可用（已自动检测）', color: '#18a058', icon: 'check' },
  skipped: { text: '未生成（图床可能已关闭派生文件）', color: '#8c8c8c', icon: 'minus' },
  failed: { text: '生成失败', color: '#d03050', icon: 'cross' },
  broken: { text: '链接不可用（自动检测失败）', color: '#d03050', icon: 'cross' },
  checking: { text: '正在检测链接可用性…', color: '#2080f0', icon: 'loading' },
};

function withStatus(row: LinkRow, kind: StatusKind): LinkRow {
  const meta = STATUS_META[kind];
  return {
    ...row,
    statusText: meta.text,
    statusColor: meta.color,
    icon: meta.icon,
    disabled: kind !== 'done' && kind !== 'ok',
  };
}

// ============ 历史变体可用性自动检测 ============
// 旧数据没有 variant_details，只能按命名规则推导地址，是否真实存在未知。
// 打开弹窗时自动用 Image 探活并缓存结果，重复打开不再重复请求。

type ProbeState = 'checking' | 'ok' | 'broken';

const PROBE_CONCURRENCY = 4;
const PROBE_TIMEOUT_MS = 8000;

const probeState = reactive(new Map<string, ProbeState>());
const probeQueue: string[] = [];
let probeActive = 0;

function enqueueProbe(url: string): void {
  if (probeState.has(url)) return;
  probeState.set(url, 'checking');
  probeQueue.push(url);
  pumpProbeQueue();
}

function pumpProbeQueue(): void {
  while (probeActive < PROBE_CONCURRENCY && probeQueue.length > 0) {
    const url = probeQueue.shift()!;
    probeActive += 1;

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (state: ProbeState): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      probeActive -= 1;
      probeState.set(url, state);
      pumpProbeQueue();
    };

    timer = setTimeout(() => finish('broken'), PROBE_TIMEOUT_MS);
    const probe = new Image();
    probe.onload = () => finish('ok');
    probe.onerror = () => finish('broken');
    probe.src = url;
  }
}

// ============ 链接行构造 ============

function variantRow(
  img: ImageRecord,
  role: VariantRole,
  format: VariantFormat,
  label: string,
): LinkRow | null {
  const entry = variantEntry(img, role, format);
  if (!entry) return null;

  if (entry.status === 'done') return withStatus({ label, value: entry.url ?? '—' }, 'done');
  if (entry.status === 'failed') return withStatus({ label, value: entry.url ?? '—' }, 'failed');
  if (entry.status === 'skipped') return withStatus({ label, value: entry.url ?? '—' }, 'skipped');

  // 旧数据：地址是推导出来的，自动探活后再决定是否可复制
  if (!entry.url) return withStatus({ label, value: '—' }, 'broken');
  const state = probeState.get(entry.url);
  if (state === 'ok') return withStatus({ label, value: entry.url }, 'ok');
  if (state === 'broken') return withStatus({ label, value: entry.url }, 'broken');
  return withStatus({ label, value: entry.url }, 'checking');
}

const originalEntries = computed<LinkRow[]>(() => {
  const img = props.image;
  if (!img) return [];
  const rows: LinkRow[] = [{ label: '原图', value: img.original_url }];
  for (const [label, format] of [['原图 WebP', 'webp'], ['原图 AVIF', 'avif']] as const) {
    const row = variantRow(img, 'original', format, label);
    if (row) rows.push(row);
  }
  return rows;
});

const previewEntries = computed<LinkRow[]>(() => {
  const img = props.image;
  if (!img) return [];
  const base = img.preview_url ?? img.original_url;
  const rows: LinkRow[] = [{ label: '预览图', value: base }];
  for (const [label, format] of [['预览 WebP', 'webp'], ['预览 AVIF', 'avif']] as const) {
    const row = variantRow(img, 'preview', format, label);
    if (row && row.value !== base) rows.push(row);
  }
  return rows;
});

const variantRows = computed<LinkRow[]>(() => [
  ...originalEntries.value.filter((row) => row.icon),
  ...previewEntries.value.filter((row) => row.icon),
]);

const notice = computed<string>(() => {
  if (!props.image) return '';
  const rows = variantRows.value;
  if (rows.length === 0) return '此图片未生成 webp/avif 变体，仅提供原图链接。';
  const usable = rows.filter((row) => row.icon === 'check').length;
  const checking = rows.filter((row) => row.icon === 'loading').length;
  if (usable === 0 && checking > 0) return '正在自动检测历史变体链接，请稍候…';
  if (usable === 0) return '此图片没有可用的 webp/avif 变体，仅提供原图链接。';
  return '';
});

const embedEntries = computed<LinkRow[]>(() => {
  const img = props.image;
  if (!img) return [];
  const alt = img.original_name;
  const preview = img.preview_url ?? img.original_url;
  return [
    { label: 'Markdown（预览）', value: `![${alt}](${preview})` },
    { label: 'Markdown（原图）', value: `![${alt}](${img.original_url})` },
    { label: 'HTML', value: `<img src="${preview}" alt="${alt}" />` },
  ];
});

const sections = computed(() => [
  { title: '原图', rows: originalEntries.value },
  { title: '预览图', rows: previewEntries.value },
  { title: '嵌入代码', rows: embedEntries.value },
]);

// 打开弹窗时自动探测旧数据推导出的变体地址
watch(
  () => [props.show, props.image?.id] as const,
  ([show]) => {
    const img = props.image;
    if (!show || !img) return;
    for (const role of ['original', 'preview'] as const) {
      for (const format of ['webp', 'avif'] as const) {
        const entry = variantEntry(img, role, format);
        if (entry?.status === 'unknown' && entry.url) enqueueProbe(entry.url);
      }
    }
  },
  { immediate: true },
);

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    message.success('已复制');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    message.success('已复制');
  }
}
</script>

<style scoped>
.link-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.notice {
  margin-bottom: 4px;
}

.section {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
  letter-spacing: 0.5px;
  text-transform: uppercase;
  margin-top: 14px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border);
}

.link-row {
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr) 16px auto;
  align-items: center;
  gap: 10px;
  padding: 2px 4px;
  margin: 0 -4px;
  border-radius: 6px;
}

.link-row:hover {
  background: var(--bg-subtle);
}

.label-text {
  font-size: 13px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-row.unavailable .label-text {
  color: var(--text-3);
}

.status {
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.status svg {
  display: block;
}

.status-spin {
  animation: status-rotate 0.9s linear infinite;
  transform-origin: center;
}

@keyframes status-rotate {
  to {
    transform: rotate(360deg);
  }
}
</style>
