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
      <div v-if="image.variants_generated !== 1" class="notice">
        <n-alert type="info" :show-icon="false" style="font-size: 12px">
          {{
            hasVariantLinks
              ? '此图片未生成 webp/avif 变体格式，下方变体链接可能 404。'
              : '此图片未生成 webp/avif 变体（图床可能已关闭派生文件），仅提供原图链接。'
          }}
        </n-alert>
      </div>

      <!-- 原图区 -->
      <div class="section">原图</div>
      <div v-for="entry in originalEntries" :key="entry.label" class="link-row">
        <div class="label" :class="{ muted: entry.muted }">{{ entry.label }}</div>
        <n-input :value="entry.value" readonly size="small" />
        <n-button size="small" @click="copy(entry.value)">复制</n-button>
      </div>

      <!-- 预览图区 -->
      <div class="section">预览图</div>
      <div v-for="entry in previewEntries" :key="entry.label" class="link-row">
        <div class="label" :class="{ muted: entry.muted }">{{ entry.label }}</div>
        <n-input :value="entry.value" readonly size="small" />
        <n-button size="small" @click="copy(entry.value)">复制</n-button>
      </div>

      <!-- 嵌入代码区 -->
      <div class="section">嵌入代码</div>
      <div v-for="entry in embedEntries" :key="entry.label" class="link-row">
        <div class="label">{{ entry.label }}</div>
        <n-input :value="entry.value" readonly size="small" />
        <n-button size="small" @click="copy(entry.value)">复制</n-button>
      </div>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useMessage } from 'naive-ui';
import type { ImageRecord } from '@/api/types';
import { variantEntry } from '@/utils/variants';

const props = defineProps<{
  show: boolean;
  image: ImageRecord | null;
}>();

const emit = defineEmits<{
  'update:show': [value: boolean];
}>();

const message = useMessage();

const originalEntries = computed(() => {
  const img = props.image;
  if (!img) return [];
  const entries: { label: string; value: string; muted?: boolean }[] = [
    { label: '原图', value: img.original_url },
  ];
  for (const [label, format] of [['原图 WebP', 'webp'], ['原图 AVIF', 'avif']] as const) {
    const entry = variantEntry(img, 'original', format);
    if (entry?.url) entries.push({ label, value: entry.url, muted: entry.muted });
  }
  return entries;
});

const previewEntries = computed(() => {
  const img = props.image;
  if (!img) return [];
  const base = img.preview_url ?? img.original_url;
  const entries: { label: string; value: string; muted?: boolean }[] = [
    { label: '预览图', value: base },
  ];
  for (const [label, format] of [['预览 WebP', 'webp'], ['预览 AVIF', 'avif']] as const) {
    const entry = variantEntry(img, 'preview', format);
    if (entry?.url && entry.url !== base) {
      entries.push({ label, value: entry.url, muted: entry.muted });
    }
  }
  return entries;
});

const hasVariantLinks = computed(() => {
  const img = props.image;
  if (!img) return false;
  return (['original', 'preview'] as const).some((role) =>
    (['webp', 'avif'] as const).some((format) => Boolean(variantEntry(img, role, format)?.url)),
  );
});

const embedEntries = computed(() => {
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
  gap: 8px;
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
  margin-top: 8px;
  padding-bottom: 2px;
  border-bottom: 1px solid var(--border);
}

.link-row {
  display: grid;
  grid-template-columns: 120px 1fr auto;
  align-items: center;
  gap: 10px;
}

.label {
  font-size: 13px;
  color: var(--text-1);
}

.label.muted {
  color: var(--text-3);
}
</style>
