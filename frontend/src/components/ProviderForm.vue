<template>
  <n-form class="provider-form" label-placement="top" :show-feedback="false" @submit.prevent>
    <div v-if="!isEdit" class="form-type-row">
      <span class="form-type-row__label">图床类型</span>
      <div class="type-switch" role="tablist" aria-label="图床类型">
        <button
          type="button"
          class="type-switch__item"
          :class="{ active: providerType === 'github' }"
          @click="setProviderType('github')"
        >
          GitHub
        </button>
        <button
          type="button"
          class="type-switch__item"
          :class="{ active: providerType === 'cloudflare_r2' }"
          @click="setProviderType('cloudflare_r2')"
        >
          Cloudflare R2
        </button>
      </div>
    </div>

    <n-grid :cols="2" :x-gap="16" :y-gap="8">
      <n-form-item-gi :span="2" label="配置名称">
        <n-input v-model:value="form.name" placeholder="例如：我的 GitHub 图床" />
      </n-form-item-gi>
    </n-grid>

    <GitHubProviderFields
      v-if="providerType === 'github'"
      v-model:changing-credentials="changingCredentials"
      :settings="githubSettings"
      :credentials="githubCreds"
      :is-edit="isEdit"
      @cancel="cancelCredentialChange"
    />
    <R2ProviderFields
      v-else
      v-model:changing-credentials="changingCredentials"
      :settings="r2Settings"
      :credentials="r2Creds"
      :is-edit="isEdit"
      @cancel="cancelCredentialChange"
    />

    <n-grid :cols="2" :x-gap="16" :y-gap="8">
      <n-form-item-gi label="命名策略">
        <template #label>
          <ProviderFieldLabel
            label="命名策略"
            hint="保留原名便于识别；时间戳避免重名；内容哈希适合长期去重。"
          />
        </template>
        <n-select
          v-model:value="namingStrategy"
          :options="[
            { label: '保留原名', value: 'keep' },
            { label: '时间戳', value: 'timestamp' },
            { label: '内容哈希', value: 'hash' },
          ]"
        />
      </n-form-item-gi>
      <n-form-item-gi label="重名冲突处理">
        <template #label>
          <ProviderFieldLabel
            label="重名冲突处理"
            hint="自动重命名会追加序号；跳过会复用已有链接；覆盖会替换远端原文件。"
          />
        </template>
        <n-select
          v-model:value="conflictStrategy"
          :options="[
            { label: '自动重命名', value: 'rename' },
            { label: '跳过', value: 'skip' },
            { label: '覆盖', value: 'overwrite' },
          ]"
        />
      </n-form-item-gi>
    </n-grid>

    <div class="form-footer">
      <div class="switch-row">
        <n-switch
          v-model:value="generateDerivatives"
          data-testid="generate-derivatives-switch"
        />
        <ProviderFieldLabel
          label="生成派生文件"
          hint="关闭后只上传原图，不生成预览图与 WebP/AVIF 变体；图库缩略图直接使用原图。"
        />
      </div>
      <div class="form-actions">
        <slot :submit="submit" :loading="loading" />
      </div>
    </div>
  </n-form>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { providerApi, type CreateProviderInput } from '@/api';
import type {
  ConflictStrategy,
  GitHubSettings,
  NamingStrategy,
  ProviderSafeView,
  R2Settings,
} from '@/api/types';
import GitHubProviderFields from './GitHubProviderFields.vue';
import ProviderFieldLabel from './ProviderFieldLabel.vue';
import R2ProviderFields from './R2ProviderFields.vue';

const props = defineProps<{
  provider?: ProviderSafeView | null;
}>();

const emit = defineEmits<{
  saved: [provider: ProviderSafeView];
}>();

const providerType = ref<'github' | 'cloudflare_r2'>('github');

function setProviderType(type: 'github' | 'cloudflare_r2'): void {
  providerType.value = type;
}

const message = useMessage();
const loading = ref(false);

const isEdit = computed(() => !!props.provider);

const form = reactive({
  name: '',
});

const githubCreds = reactive({ token: '' });
const githubSettings = reactive<GitHubSettings>({
  owner: '',
  repo: '',
  branch: 'main',
  remoteDir: '',
  cdnType: 'jsdelivr',
  customDomain: '',
});

const r2Creds = reactive({ accessKeyId: '', secretAccessKey: '', accountId: '' });
const r2Settings = reactive<R2Settings>({ bucket: '', customDomain: '', remoteDir: '' });

// 编辑模式下凭证默认不展示，必须手动点击「更换」才会提交新凭证
const changingCredentials = ref(false);

function cancelCredentialChange(): void {
  changingCredentials.value = false;
  githubCreds.token = '';
  r2Creds.accessKeyId = '';
  r2Creds.secretAccessKey = '';
  r2Creds.accountId = '';
}

const namingStrategy = ref<NamingStrategy>('keep');
const conflictStrategy = ref<ConflictStrategy>('rename');
const generateDerivatives = ref(true);

// 编辑模式：用现有 settings 回填
watch(
  () => props.provider,
  (p) => {
    if (!p) return;
    form.name = p.name;
    providerType.value = p.provider_type;
    changingCredentials.value = false;
    const s = p.settings as Record<string, unknown>;
    if (p.provider_type === 'github') {
      Object.assign(githubSettings, {
        owner: s.owner ?? '',
        repo: s.repo ?? '',
        branch: s.branch ?? 'main',
        remoteDir: s.remoteDir ?? '',
        cdnType: s.cdnType ?? 'jsdelivr',
        customDomain: s.customDomain ?? '',
      });
    } else {
      Object.assign(r2Settings, {
        bucket: s.bucket ?? '',
        customDomain: s.customDomain ?? '',
        remoteDir: s.remoteDir ?? '',
      });
    }
    namingStrategy.value = (s.namingStrategy as NamingStrategy) ?? 'keep';
    conflictStrategy.value = (s.conflictStrategy as ConflictStrategy) ?? 'rename';
    generateDerivatives.value = s.generateDerivatives !== false;
  },
  { immediate: true },
);

function buildPayload(): CreateProviderInput {
  const commonSettings = {
    namingStrategy: namingStrategy.value,
    conflictStrategy: conflictStrategy.value,
    generateDerivatives: generateDerivatives.value,
  };
  if (providerType.value === 'github') {
    const settings: Record<string, unknown> = {
      owner: githubSettings.owner.trim(),
      repo: githubSettings.repo.trim(),
      branch: (githubSettings.branch || 'main').trim() || 'main',
      cdnType: githubSettings.cdnType,
      ...commonSettings,
    };
    const remoteDir = (githubSettings.remoteDir ?? '').trim();
    if (remoteDir) settings.remoteDir = remoteDir;
    const customDomain = (githubSettings.customDomain ?? '').trim();
    if (githubSettings.cdnType === 'custom' && customDomain) {
      settings.customDomain = customDomain;
    }
    return {
      provider_type: 'github',
      name: form.name.trim(),
      credentials: { token: githubCreds.token.trim() },
      settings,
    };
  }
  const settings: Record<string, unknown> = {
    bucket: r2Settings.bucket,
    ...commonSettings,
  };
  if (r2Settings.customDomain) settings.customDomain = r2Settings.customDomain;
  if (r2Settings.remoteDir) settings.remoteDir = r2Settings.remoteDir;
  return {
    provider_type: 'cloudflare_r2',
    name: form.name,
    credentials: { ...r2Creds },
    settings,
  };
}

async function submit(): Promise<ProviderSafeView | null> {
  if (!form.name.trim()) {
    message.warning('请填写配置名称');
    return null;
  }
  const payload = buildPayload();
  // 新增时必须填写凭证；编辑时只有点了「更换」才要求填写
  const mustProvideCredentials = !isEdit.value || changingCredentials.value;
  if (providerType.value === 'github') {
    if (mustProvideCredentials && !payload.credentials.token) {
      message.warning(
        isEdit.value ? '请输入新的 Token，或取消更换' : '请填写 GitHub Token',
      );
      return null;
    }
    if (!githubSettings.owner.trim() || !githubSettings.repo.trim()) {
      message.warning('请填写仓库所有者与仓库名');
      return null;
    }
  } else {
    if (!r2Settings.bucket) {
      message.warning('请填写 Bucket 名称');
      return null;
    }
    if (mustProvideCredentials) {
      const missing: string[] = [];
      if (!r2Creds.accessKeyId) missing.push('Access Key ID');
      if (!r2Creds.secretAccessKey) missing.push('Secret Access Key');
      if (!r2Creds.accountId) missing.push('Account ID');
      if (missing.length > 0) {
        message.warning(`请填写 ${missing.join('、')}`);
        return null;
      }
    }
  }

  loading.value = true;
  try {
    let saved: ProviderSafeView;
    if (isEdit.value && props.provider) {
      // 编辑：未主动更换时完全不提交 credentials，避免空值覆盖原配置
      const update: Record<string, unknown> = { name: payload.name, settings: payload.settings };
      if (changingCredentials.value) {
        update.credentials = payload.credentials;
      }
      saved = await providerApi.update(props.provider.id, update);
    } else {
      saved = await providerApi.create(payload);
    }
    emit('saved', saved);
    return saved;
  } catch (e) {
    message.error((e as Error).message);
    return null;
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.form-type-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.form-type-row__label {
  font-size: 14px;
  line-height: 1.25;
  color: var(--text-1);
}

.type-switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  background: var(--bg-muted);
  border-radius: 6px;
}

.type-switch__item {
  padding: 4px 12px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.type-switch__item:hover {
  color: var(--text-1);
}

.type-switch__item.active {
  background: #fff;
  color: var(--text-1);
  box-shadow: 0 0 0 1px var(--border);
}

.switch-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.form-footer {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: auto;
  padding: 6px 0 2px;
  background: #fff;
  border-top: 1px solid var(--border);
}

.form-actions {
  display: flex;
  justify-content: flex-end;
}
</style>
