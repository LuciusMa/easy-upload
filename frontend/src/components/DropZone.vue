<template>
  <div
    class="dropzone"
    :class="{ over: dragging }"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
    @click="pickFiles"
  >
    <div class="inner">
      <div class="main-text">拖拽图片到此处，或点击选择文件</div>
      <div class="sub-text">支持文件夹拖拽 / 直接粘贴截图（Cmd/Ctrl+V）</div>
      <div class="btn-row" @click.stop>
        <n-button size="small" @click="pickFiles">选择文件</n-button>
        <n-button size="small" @click="pickFolder">选择文件夹</n-button>
      </div>
    </div>

    <input
      ref="fileInput"
      type="file"
      multiple
      accept="image/*"
      tabindex="-1"
      class="hidden-input"
      @change="onFileInput"
    />
    <input
      ref="folderInput"
      type="file"
      webkitdirectory
      directory
      tabindex="-1"
      class="hidden-input"
      @change="onFolderInput"
    />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  filesFromDrop,
  filesFromFileInput,
  filesFromFolderInput,
  filesFromPaste,
  pickDirectoryImages,
  type PickedFile,
} from '@/utils/folderDrop';

const emit = defineEmits<{
  files: [files: PickedFile[]];
}>();

const dragging = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const folderInput = ref<HTMLInputElement | null>(null);

function pickFiles(): void {
  fileInput.value?.click();
}

async function pickFolder(): Promise<void> {
  const result = await pickDirectoryImages();
  if (result === 'aborted') return;
  if (Array.isArray(result)) {
    if (result.length) emit('files', result);
    return;
  }
  // 不支持或失败时回退到目录 input
  folderInput.value?.click();
}

function onFileInput(e: Event): void {
  const input = e.target as HTMLInputElement;
  const files = filesFromFileInput(input);
  if (files.length) emit('files', files);
  input.value = '';
}

function onFolderInput(e: Event): void {
  const input = e.target as HTMLInputElement;
  const files = filesFromFolderInput(input);
  if (files.length) emit('files', files);
  input.value = '';
}

// ============ 拖拽（支持文件夹递归） ============

let dragDepth = 0;

function onDragEnter(): void {
  dragDepth += 1;
  dragging.value = true;
}

function onDragLeave(): void {
  dragDepth -= 1;
  if (dragDepth <= 0) {
    dragDepth = 0;
    dragging.value = false;
  }
}

async function onDrop(e: DragEvent): Promise<void> {
  dragDepth = 0;
  dragging.value = false;
  const files = await filesFromDrop(e.dataTransfer);
  if (files.length) emit('files', files);
}

// ============ 全局粘贴 ============

function onPaste(e: ClipboardEvent): void {
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
    return;
  }
  const files = filesFromPaste(e.clipboardData);
  if (files.length) {
    e.preventDefault();
    emit('files', files);
  }
}

onMounted(() => document.addEventListener('paste', onPaste));
onBeforeUnmount(() => document.removeEventListener('paste', onPaste));
</script>

<style scoped>
.dropzone {
  position: relative;
  border: 2px dashed var(--border-strong);
  border-radius: 10px;
  padding: 48px 24px;
  text-align: center;
  cursor: pointer;
  transition:
    border-color 0.2s,
    background 0.2s;
  background: #fff;
}

.dropzone:hover,
.dropzone.over {
  border-color: var(--text-1);
  background: var(--bg-subtle);
}

.main-text {
  font-size: 16px;
  font-weight: 600;
}

.sub-text {
  margin-top: 8px;
  font-size: 13px;
  color: var(--text-3);
}

.btn-row {
  margin-top: 20px;
  display: flex;
  gap: 12px;
  justify-content: center;
}

/* 隐藏但可触发：不能用 display:none（WebView 中 .click() 静默失败） */
.hidden-input {
  position: absolute;
  left: -9999px;
  top: 0;
  width: 0;
  height: 0;
  opacity: 0;
  pointer-events: none;
}
</style>
