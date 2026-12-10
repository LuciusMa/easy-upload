<template>
  <div>
    <n-spin :show="loading">
      <n-empty v-if="!loading && images.length === 0" description="暂无图片" style="padding: 60px 0" />
      <div v-else class="grid">
        <div v-for="img in images" :key="img.id" class="card">
          <div class="thumb" @click.prevent="onThumbClick(img)" @mouseenter="preloadOriginal(img)">
            <picture v-if="!brokenIds.has(img.id)">
              <template v-if="!noSourcesIds.has(img.id) && !originalOnlyIds.has(img.id)">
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
              </template>
              <!-- fallback：预览图优先，没有预览图时直接用原图 -->
              <img
                :key="thumbKey(img)"
                :src="thumbSrc(img)"
                :alt="img.original_name"
                loading="lazy"
                decoding="async"
                @error="onThumbError(img, $event)"
              />
            </picture>
            <!-- 预览图与原图都加载失败时给占位，避免整块空白 -->
            <div v-else class="thumb-broken" :title="img.original_name">
              <span class="broken-mark">!</span>
              <span>图片加载失败</span>
            </div>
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

    <n-modal
      v-model:show="viewerShow"
      preset="card"
      :title="viewerImage?.original_name"
      :style="{ width: 'fit-content', maxWidth: '94vw', minWidth: '320px' }"
      content-style="padding: 12px 16px 16px;"
      :bordered="false"
      @after-leave="resetViewer"
    >
      <div v-if="viewerImage" class="viewer-stage" :style="stageStyle">
        <!-- 已在图库加载过的预览图先顶上，原图加载完成后淡入覆盖 -->
        <img
          v-if="viewerPreviewSrc && !previewFailed"
          class="viewer-preview"
          :src="viewerPreviewSrc"
          alt=""
          @error="previewFailed = true"
        />
        <img
          v-if="!originalFailed"
          class="viewer-img"
          :class="{ visible: originalLoaded }"
          :src="viewerImage.original_url"
          :alt="viewerImage.original_name"
          @load="originalLoaded = true"
          @error="originalFailed = true"
        />
        <div v-if="!originalLoaded && !originalFailed" class="viewer-loading">
          <n-spin size="small" />
        </div>
        <div v-if="originalFailed && (!viewerPreviewSrc || previewFailed)" class="viewer-failed">
          图片加载失败，
          <a :href="viewerImage.original_url" target="_blank" rel="noopener">在新窗口打开原图</a>
        </div>
        <div v-else-if="originalFailed" class="viewer-tip">
          原图加载失败，当前显示预览图
          <a :href="viewerImage.original_url" target="_blank" rel="noopener">打开原图</a>
        </div>
      </div>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, type CSSProperties } from 'vue';
import type { ImageRecord } from '@/api/types';
import { previewFallbackUrl, variantEntry } from '@/utils/variants';
import { formatSize } from '@/utils/format';

defineProps<{
  images: ImageRecord[];
  loading: boolean;
}>();

const emit = defineEmits<{
  copy: [image: ImageRecord];
}>();

/** 只展示已确认生成成功的预览变体，旧数据推导出的地址可能 404 */
function previewVariantUrl(img: ImageRecord, format: 'webp' | 'avif'): string | undefined {
  const entry = variantEntry(img, 'preview', format);
  return entry?.status === 'done' ? (entry.url ?? undefined) : undefined;
}

function previewWebpUrl(img: ImageRecord): string | undefined {
  return previewVariantUrl(img, 'webp');
}

function previewAvifUrl(img: ImageRecord): string | undefined {
  return previewVariantUrl(img, 'avif');
}

// 加载失败按 变体 → 预览图 → 原图 → 占位 逐级回退
const noSourcesIds = reactive(new Set<number>());
const originalOnlyIds = reactive(new Set<number>());
const brokenIds = reactive(new Set<number>());

function thumbSrc(img: ImageRecord): string {
  return originalOnlyIds.has(img.id) ? img.original_url : previewFallbackUrl(img);
}

function thumbKey(img: ImageRecord): string {
  if (originalOnlyIds.has(img.id)) return 'original';
  if (noSourcesIds.has(img.id)) return 'preview';
  return 'auto';
}

function onThumbError(img: ImageRecord, event: Event): void {
  const el = event.target as HTMLImageElement;
  const current = el.currentSrc || el.src;
  const preview = previewFallbackUrl(img);
  // 变体 source 加载失败：去掉 source，回到预览图
  if (!noSourcesIds.has(img.id) && !originalOnlyIds.has(img.id) && current !== preview) {
    noSourcesIds.add(img.id);
    return;
  }
  // 预览图也失败：退到原图
  if (current !== img.original_url) {
    originalOnlyIds.add(img.id);
    return;
  }
  brokenIds.add(img.id);
}

// ============ 大图预览 ============

const viewerShow = ref(false);
const viewerImage = ref<ImageRecord | null>(null);
const originalLoaded = ref(false);
const originalFailed = ref(false);
const previewFailed = ref(false);

// 窗口尺寸变化时重新计算预览尺寸，避免弹窗被撑出屏幕
const viewport = ref({ w: window.innerWidth, h: window.innerHeight });
function onResize(): void {
  viewport.value = { w: window.innerWidth, h: window.innerHeight };
}
onMounted(() => window.addEventListener('resize', onResize));
onBeforeUnmount(() => window.removeEventListener('resize', onResize));

/** 先按图片元数据定好展示区域，避免原图加载前后弹窗尺寸跳变 */
const stageStyle = computed<CSSProperties>(() => {
  const img = viewerImage.value;
  if (!img) return {};
  const maxW = Math.min(viewport.value.w * 0.88, 1200);
  const maxH = viewport.value.h * 0.76;
  if (img.width && img.height) {
    const scale = Math.min(maxW / img.width, maxH / img.height, 1);
    return {
      width: `${Math.max(1, Math.round(img.width * scale))}px`,
      height: `${Math.max(1, Math.round(img.height * scale))}px`,
    };
  }
  return { width: `${Math.round(maxW)}px`, height: `${Math.round(maxH)}px` };
});

/** 图库缩略图已加载过的预览图，可作为原图加载前的即时占位 */
const viewerPreviewSrc = computed<string>(() => {
  const img = viewerImage.value;
  if (!img || !img.preview_url || img.preview_url === img.original_url) return '';
  return img.preview_url;
});

function onThumbClick(img: ImageRecord): void {
  viewerImage.value = img;
  originalLoaded.value = false;
  originalFailed.value = false;
  previewFailed.value = false;
  viewerShow.value = true;
}

function resetViewer(): void {
  viewerImage.value = null;
  originalLoaded.value = false;
  originalFailed.value = false;
  previewFailed.value = false;
}

// 悬浮缩略图时预热原图，点击打开时通常已进入缓存
const preloadedUrls = new Set<string>();
function preloadOriginal(img: ImageRecord): void {
  if (!img.original_url || preloadedUrls.has(img.original_url)) return;
  preloadedUrls.add(img.original_url);
  const probe = new Image();
  probe.src = img.original_url;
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

.thumb-broken {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-3);
}

.broken-mark {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  color: var(--text-3);
}

.viewer-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 4px;
  background: var(--bg-subtle);
}

.viewer-preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.viewer-img {
  position: relative;
  width: 100%;
  height: 100%;
  object-fit: contain;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.viewer-img.visible {
  opacity: 1;
}

.viewer-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.viewer-failed {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  font-size: 13px;
  color: var(--text-3);
  text-align: center;
}

.viewer-tip {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translateX(-50%);
  padding: 4px 10px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.92);
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
}

.viewer-failed a,
.viewer-tip a {
  color: var(--text-1);
  text-decoration: underline;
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
