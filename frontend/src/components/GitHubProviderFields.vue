<template>
  <n-grid :cols="2" :x-gap="16" :y-gap="8">
    <n-form-item-gi v-if="!isEdit || changingCredentials" :span="2">
      <template #label>
        <ProviderFieldLabel
          label="访问令牌（Token）"
          hint="需 repo 权限；粘贴后会自动去掉首尾空格。"
        >
          <a class="label-link" :href="tokenHelpUrl" target="_blank" rel="noopener">
            如何获取？
          </a>
        </ProviderFieldLabel>
      </template>
      <n-input
        v-model:value="credentials.token"
        type="password"
        show-password-on="click"
        placeholder="ghp_xxxxxxxx"
      />
      <div v-if="isEdit" class="credential-hint-row">
        <n-button text size="tiny" @click="$emit('cancel')">取消更换</n-button>
      </div>
    </n-form-item-gi>
    <n-form-item-gi v-else :span="2">
      <template #label>
        <ProviderFieldLabel label="访问令牌（Token）" hint="已保存的凭证出于安全不回显。" />
      </template>
      <div class="credential-kept">
        <span>已保存，出于安全不回显</span>
        <n-button
          text
          type="primary"
          size="tiny"
          @click="$emit('update:changingCredentials', true)"
        >
          更换 Token
        </n-button>
      </div>
    </n-form-item-gi>

    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel
          label="仓库所有者（owner）"
          hint="GitHub 用户名或组织名，可整段粘贴仓库地址。"
        />
      </template>
      <n-input v-model:value="settings.owner" placeholder="your-name" />
    </n-form-item-gi>
    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel
          label="仓库名（repo）"
          hint="仓库需已存在，且至少有一次提交。"
        />
      </template>
      <n-input v-model:value="settings.repo" placeholder="image-bed" />
    </n-form-item-gi>
    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel label="分支" hint="与仓库实际分支一致，默认 main。" />
      </template>
      <n-input v-model:value="settings.branch" placeholder="main" />
    </n-form-item-gi>
    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel label="远程目录（可选）" hint="可留空；建议填写 images。" />
      </template>
      <n-input v-model:value="settings.remoteDir" placeholder="images" />
    </n-form-item-gi>
    <n-form-item-gi :span="settings.cdnType === 'custom' ? 1 : 2">
      <template #label>
        <ProviderFieldLabel label="链接类型" :hint="cdnHint" />
      </template>
      <n-select
        v-model:value="settings.cdnType"
        :options="[
          { label: 'jsDelivr CDN（推荐）', value: 'jsdelivr' },
          { label: 'GitHub Raw', value: 'raw' },
          { label: '自定义域名', value: 'custom' },
        ]"
      />
    </n-form-item-gi>
    <n-form-item-gi v-if="settings.cdnType === 'custom'">
      <template #label>
        <ProviderFieldLabel
          label="自定义域名"
          hint="不带末尾斜杠，例如 https://cdn.example.com。"
        />
      </template>
      <n-input v-model:value="settings.customDomain" placeholder="https://cdn.example.com" />
    </n-form-item-gi>
  </n-grid>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { GitHubSettings } from '@/api/types';
import { parseRepoAddress } from '@/utils/providerConfig';
import ProviderFieldLabel from './ProviderFieldLabel.vue';

const props = defineProps<{
  settings: GitHubSettings;
  credentials: { token: string };
  isEdit: boolean;
  changingCredentials: boolean;
}>();

defineEmits<{
  'update:changingCredentials': [value: boolean];
  cancel: [];
}>();

const tokenHelpUrl =
  'https://github.com/settings/tokens/new?scopes=repo&description=EasyUpload';

const cdnHint = computed(() => {
  switch (props.settings.cdnType) {
    case 'jsdelivr':
      return '国内访问快，仅支持公开仓库。';
    case 'raw':
      return '实时直连，国内访问较慢。';
    default:
      return '需已配置到该仓库的自定义域名。';
  }
});

/** 粘贴完整仓库地址或 owner/repo 时自动拆分 */
function applyRepoAddress(raw: string): void {
  const parsed = parseRepoAddress(raw);
  if (!parsed) return;
  if (props.settings.owner !== parsed.owner) props.settings.owner = parsed.owner;
  if (props.settings.repo !== parsed.repo) props.settings.repo = parsed.repo;
}

watch(() => props.settings.owner, applyRepoAddress);
watch(() => props.settings.repo, applyRepoAddress);
</script>

<style src="./providerForm.css"></style>
