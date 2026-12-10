<template>
  <div>
    <n-spin :show="loading">
      <n-empty v-if="!loading && images.length === 0" description="暂无图片" style="padding: 60px 0" />
      <div v-else class="grid">
        <div v-for="img in images" :key="img.id" class="card">
          <div class="thumb" @click.prevent="onThumbClick(img)">
            <picture>
              <!-- avif 优先（Chrome 85+, Firefox 95+, Safari 16+） -->
              <source
                v-if="previewAvifUrl(img)"
                :srcset="previewAvifUrl(img)"
                type="image/avif"
              />
              <!-- webp 次之（Chrome 32+, Firefox 65+, Safari 14+） -->
              <source
                v-if="previewWebpUrl(img)"
                :srcset="previewWebpUrl(img)"
                type="image/webp"
              />
              <!-- fallback：原图（可能是 jpg/png 等） -->
              <img
                :src="previewFallbackUrl(img)"
                :alt="img.original_name"
                loading="lazy"
                decoding="async"
              />
            </picture>
          </div>
          <div class="meta">
            <div class="name" :title="img.original_name">{{ img.original_name }}</div>
            <div class="sub">{{ formatSize(img.original_size) }}</div>
          </div>
          <div class="ops">
            <n-button size="tiny" text type="primary" @click="emit('copy', img)">复制链接</n-button>
            <slot name="extra" :image="img" />
          </div>
        </div>
      </div>
    </n-spin>
  </div>
</template>

<script setup lang="ts">
import { h, ref } from 'vue';
import { NImage, useDialog } from 'naive-ui';
import type { ImageRecord } from '@/api/types';
import { previewFallbackUrl, variantEntry } from '@/utils/variants';
import { formatSize } from '@/utils/format';

const props = defineProps<{
  images: ImageRecord[];
  loading: boolean;
}>();

const emit = defineEmits<{
  copy: [image: ImageRecord];
}>();

const dialog = useDialog();
const viewerShow = ref(false);
const viewerSrc = ref('');

function previewWebpUrl(img: ImageRecord): string | undefined {
  return variantEntry(img, 'preview', 'webp')?.url ?? undefined;
}

function previewAvifUrl(img: ImageRecord): string | undefined {
  return variantEntry(img, 'preview', 'avif')?.url ?? undefined;
}

function onThumbClick(img: ImageRecord): void {
  // 点击缩略图弹出 naive-ui 图片预览（支持 zoom 放大）
  dialog.info({
    title: img.original_name,
    content: () => h(NImage, {
      src: img.original_url,
      objectFit: 'contain',
      imgProps: { style: 'max-width: 90vw; max-height: 80vh; border-radius: 4px' },
      previewDisabled: true,
    }),
    showIcon: false,
    closable: true,
    style: { maxWidth: '95vw' },
  });
}
</script>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 16px;
}

.card {
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  background: #fff;
  display: flex;
  flex-direction: column;
  cursor: pointer;
  transition: border-color 0.15s;
}

.card:hover {
  border-color: var(--success);
}

.thumb {
  aspect-ratio: 1;
  background: var(--bg-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.thumb picture,
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.meta {
  padding: 8px 10px 0;
}

.name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sub {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 2px;
}

.ops {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 6px 10px 8px;
}
</style>
