<template>
  <div v-if="!isEdit" class="github-guide">
    <div class="github-guide__title">三步完成配置</div>
    <ol class="github-guide__steps">
      <li>
        创建 Token，勾选 <code>repo</code> 权限
        <a :href="tokenHelpUrl" target="_blank" rel="noopener">去创建 →</a>
      </li>
      <li>填写仓库所有者、仓库名与分支</li>
      <li>点击「保存并测试」，提示连接成功即可</li>
    </ol>
  </div>

  <n-form-item v-if="!isEdit || changingCredentials" label="访问令牌（Token）">
    <n-input
      v-model:value="credentials.token"
      type="password"
      show-password-on="click"
      placeholder="ghp_xxxxxxxx"
    />
    <div class="field-hint">
      需 repo 权限，粘贴后自动去空格
      <a :href="tokenHelpUrl" target="_blank" rel="noopener">如何获取？</a>
    </div>
  </n-form-item>
  <n-form-item v-else label="访问令牌（Token）">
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
  </n-form-item>
  <div v-if="isEdit && changingCredentials" class="credential-hint-row">
    <n-button text size="tiny" @click="$emit('cancel')">取消更换</n-button>
  </div>

  <n-grid :cols="2" :x-gap="12">
    <n-form-item-gi label="仓库所有者（owner）">
      <n-input v-model:value="settings.owner" placeholder="your-name" />
      <div class="field-hint">GitHub 用户名或组织名，可整段粘贴仓库地址</div>
    </n-form-item-gi>
    <n-form-item-gi label="仓库名（repo）">
      <n-input v-model:value="settings.repo" placeholder="image-bed" />
      <div class="field-hint">需已存在，且至少有一次提交</div>
    </n-form-item-gi>
    <n-form-item-gi label="分支">
      <n-input v-model:value="settings.branch" placeholder="main" />
      <div class="field-hint">与仓库实际分支一致，默认 main</div>
    </n-form-item-gi>
    <n-form-item-gi label="远程目录（可选）">
      <n-input v-model:value="settings.remoteDir" placeholder="images" />
      <div class="field-hint">可留空，建议填 images</div>
    </n-form-item-gi>
    <n-form-item-gi label="链接类型">
      <n-select
        v-model:value="settings.cdnType"
        :options="[
          { label: 'jsDelivr CDN（推荐）', value: 'jsdelivr' },
          { label: 'GitHub Raw', value: 'raw' },
          { label: '自定义域名', value: 'custom' },
        ]"
      />
      <div class="field-hint">{{ cdnHint }}</div>
    </n-form-item-gi>
    <n-form-item-gi v-if="settings.cdnType === 'custom'" label="自定义域名">
      <n-input v-model:value="settings.customDomain" placeholder="https://cdn.example.com" />
      <div class="field-hint">不带末尾斜杠，例如 https://cdn.example.com</div>
    </n-form-item-gi>
  </n-grid>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { GitHubSettings } from '@/api/types';
import { parseRepoAddress } from '@/utils/providerConfig';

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
      return '国内访问快，仅支持公开仓库';
    case 'raw':
      return '实时直连，国内访问较慢';
    default:
      return '需已配置到该仓库的自定义域名';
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
