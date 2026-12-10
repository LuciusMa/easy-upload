<template>
  <n-layout has-sider style="height: 100vh">
    <n-layout-sider
      bordered
      :width="200"
      :native-scrollbar="false"
      style="background: var(--bg-subtle)"
    >
      <div class="sider-inner">
        <div>
          <div class="logo">EasyUpload</div>
          <n-menu
            :value="activeKey"
            :options="menuOptions"
            @update:value="onSelect"
          />
        </div>
        <div class="sider-footer">
          <div
            v-if="uploadSummary.active > 0"
            class="upload-mini"
            title="查看上传队列"
            @click="router.push({ name: 'home' })"
          >
            <div class="upload-mini-text">
              <span>上传中 {{ uploadSummary.active }} 个</span>
              <span>{{ uploadSummary.percent }}%</span>
            </div>
            <n-progress
              type="line"
              :percentage="uploadSummary.percent"
              :show-indicator="false"
              :height="4"
            />
          </div>
          <n-select
            :value="providerStore.current?.id ?? null"
            :options="providerOptions"
            placeholder="选择图床"
            size="small"
            @update:value="onProviderChange"
          />
          <div class="user-row">
            <span class="username">{{ auth.username || '本地模式' }}</span>
            <n-button v-if="auth.authEnabled" text size="tiny" @click="onLogout">退出</n-button>
          </div>
        </div>
      </div>
    </n-layout-sider>
    <n-layout-content style="overflow: auto">
      <router-view />
    </n-layout-content>
    <div class="task-stack">
      <UploadTaskCard
        v-if="showUploadCard"
        :summary="uploadSummary"
        :current-name="uploadingName"
        @open="onOpenUpload"
      />
      <FolderDeleteTaskCard
        :task="deletionTask"
        @dismiss="folderDeletion.dismiss"
        @go-residuals="onGoResiduals"
      />
      <ImageRepairTaskCard :task="repairTask" @dismiss="imageRepair.dismiss" />
    </div>
  </n-layout>
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NIcon, type MenuOption } from 'naive-ui';
import { residualApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useProviderStore } from '@/stores/provider';
import { useUploader } from '@/composables/useUploader';
import { useFolderDeletion } from '@/composables/useFolderDeletion';
import { useImageRepair } from '@/composables/useImageRepair';
import FolderDeleteTaskCard from '@/components/FolderDeleteTaskCard.vue';
import ImageRepairTaskCard from '@/components/ImageRepairTaskCard.vue';
import UploadTaskCard from '@/components/UploadTaskCard.vue';

// 内联极简 SVG 图标，避免额外图标依赖
function renderIcon(paths: string) {
  return () =>
    h(
      NIcon,
      { size: 18 },
      {
        default: () =>
          h(
            'svg',
            { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 },
            [h('path', { d: paths, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })],
          ),
      },
    );
}

const auth = useAuthStore();
const providerStore = useProviderStore();
const uploader = useUploader();
const uploadSummary = uploader.summary;
const folderDeletion = useFolderDeletion();
const { task: deletionTask } = folderDeletion;
const imageRepair = useImageRepair();
const { task: repairTask } = imageRepair;
const route = useRoute();
const router = useRouter();

// 离开上传页后，如果有进行中或失败的上传，用右下角任务卡持续展示
const showUploadCard = computed(
  () =>
    route.name !== 'home' &&
    (uploadSummary.value.active > 0 || uploadSummary.value.failed > 0),
);
const uploadingName = computed(
  () =>
    uploader.items.find((i) => i.status === 'uploading' || i.status === 'compressing')
      ?.relativePath ?? null,
);

const residualCount = ref(0);

const menuOptions = computed<MenuOption[]>(() => [
  { label: '上传', key: 'home', icon: renderIcon('M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3') },
  { label: '图库', key: 'gallery', icon: renderIcon('M4 5a1 1 0 011-1h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm4 4l3 3 2-2 3 3M8 8h.01') },
  { label: '同步', key: 'sync', icon: renderIcon('M4 4v6h6M20 20v-6h-6M5 9a8 8 0 0114-3M19 15a8 8 0 01-14 3') },
  {
    label: residualCount.value > 0 ? `残留清理 (${residualCount.value})` : '残留清理',
    key: 'residuals',
    icon: renderIcon('M5 7h14M10 7V5h4v2m-7 0l1 12h8l1-12'),
  },
  { label: '设置', key: 'settings', icon: renderIcon('M12 15a3 3 0 100-6 3 3 0 000 6zm7-3a7 7 0 01-.4 2.3l2 1.6-2 3.4-2.4-1a7 7 0 01-2 1.2L14 22h-4l-.2-2.5a7 7 0 01-2-1.2l-2.4 1-2-3.4 2-1.6A7 7 0 015 12a7 7 0 01.4-2.3l-2-1.6 2-3.4 2.4 1a7 7 0 012-1.2L10 2h4l.2 2.5a7 7 0 012 1.2l2.4-1 2 3.4-2 1.6A7 7 0 0119 12z') },
]);

async function refreshResidualCount(): Promise<void> {
  const id = providerStore.current?.id;
  if (!id) {
    residualCount.value = 0;
    return;
  }
  try {
    const result = await residualApi.list({
      providerConfigId: id,
      status: 'pending',
      page: 1,
      pageSize: 1,
    });
    residualCount.value = result.total;
  } catch {
    residualCount.value = 0;
  }
}

const activeKey = computed(() => (route.name as string) ?? 'home');

const providerOptions = computed(() =>
  providerStore.active.map((p) => ({
    label: p.name,
    value: p.id,
  })),
);

function onSelect(key: string): void {
  void router.push({ name: key });
}

function onProviderChange(value: number): void {
  providerStore.setCurrent(value);
}

function onOpenUpload(): void {
  void router.push({ name: 'home' });
}

function onGoResiduals(): void {
  void router.push({ name: 'residuals' });
}

function onLogout(): void {
  auth.logout();
  void router.push({ name: 'login' });
}

watch(
  () => providerStore.current?.id,
  () => {
    void refreshResidualCount();
  },
);

watch(
  () => route.fullPath,
  () => {
    void refreshResidualCount();
  },
);

onMounted(async () => {
  await providerStore.load();
  await refreshResidualCount();
});
</script>

<style scoped>
.logo {
  padding: 20px 16px 12px;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.task-stack {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 2000;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
}

.sider-inner {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
}

.sider-footer {
  padding: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.upload-mini {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: #fff;
  cursor: pointer;
  transition: border-color 0.2s;
}

.upload-mini:hover {
  border-color: var(--border-strong);
}

.upload-mini-text {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--text-2);
}

.user-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-2);
}

.username {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
