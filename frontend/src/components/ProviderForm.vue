<template>
  <n-form label-placement="top" @submit.prevent>
    <n-form-item label="配置名称">
      <n-input v-model:value="form.name" placeholder="例如：我的 GitHub 图床" />
    </n-form-item>

    <n-form-item v-if="!isEdit" label="图床类型">
      <n-radio-group v-model:value="form.provider_type">
        <n-radio-button value="github">GitHub</n-radio-button>
        <n-radio-button value="cloudflare_r2">Cloudflare R2</n-radio-button>
      </n-radio-group>
    </n-form-item>

    <GitHubProviderFields
      v-if="form.provider_type === 'github'"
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

    <n-grid :cols="2" :x-gap="12">
      <n-form-item-gi label="命名策略">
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

    <n-form-item label="生成派生文件">
      <div class="switch-row">
        <n-switch
          v-model:value="generateDerivatives"
          data-testid="generate-derivatives-switch"
        />
        <span class="switch-hint">
          关闭后只上传原图，不生成预览图与 WebP/AVIF 变体；图库缩略图直接使用原图。
        </span>
      </div>
    </n-form-item>

    <slot :submit="submit" :loading="loading" />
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
import R2ProviderFields from './R2ProviderFields.vue';

const props = defineProps<{
  provider?: ProviderSafeView | null;
}>();

const emit = defineEmits<{
  saved: [provider: ProviderSafeView];
}>();

const message = useMessage();
const loading = ref(false);

const isEdit = computed(() => !!props.provider);

const form = reactive({
  name: '',
  provider_type: 'github' as 'github' | 'cloudflare_r2',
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
    form.provider_type = p.provider_type;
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
  if (form.provider_type === 'github') {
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
  if (form.provider_type === 'github') {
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
    if (
      mustProvideCredentials &&
      (!r2Creds.accessKeyId || !r2Creds.secretAccessKey || !r2Creds.accountId)
    ) {
      message.warning(
        isEdit.value ? '更换 R2 凭证需完整填写三项' : '请填写完整的 R2 凭证',
      );
      return null;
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
.switch-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.switch-hint {
  font-size: 12px;
  color: #999;
  line-height: 1.5;
}
</style>
