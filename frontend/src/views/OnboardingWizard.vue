<template>
  <div class="page">
    <n-card class="card">
      <div class="title">欢迎使用 EasyUpload</div>
      <n-steps :current="currentStep" style="margin-bottom: 32px">
        <n-step title="设置密码" :disabled="skipPasswordStep" />
        <n-step title="配置图床" />
        <n-step title="测试连接" />
      </n-steps>

      <!-- 第一步：设置管理员密码 -->
      <div v-if="currentStep === 1">
        <n-form @submit.prevent>
          <n-form-item label="管理员用户名">
            <n-input v-model:value="username" placeholder="admin" />
          </n-form-item>
          <n-form-item label="密码（至少 8 位）">
            <n-input
              v-model:value="password"
              type="password"
              show-password-on="click"
            />
          </n-form-item>
          <n-form-item label="确认密码">
            <n-input
              v-model:value="password2"
              type="password"
              show-password-on="click"
              @keyup.enter="onInitPassword"
            />
          </n-form-item>
          <n-button type="primary" block :loading="loading" @click="onInitPassword">
            下一步
          </n-button>
        </n-form>
      </div>

      <!-- 第二步：配置图床 -->
      <div v-else-if="currentStep === 2">
        <ProviderForm @saved="onProviderSaved">
          <template #default="{ submit, loading: saving }">
            <n-button type="primary" block :loading="saving" @click="submit">
              保存并下一步
            </n-button>
          </template>
        </ProviderForm>
      </div>

      <!-- 第三步：测试连接 -->
      <div v-else>
        <div class="test-box">
          <n-alert v-if="testResult" :type="testResult.ok ? 'success' : 'error'" :bordered="false">
            {{ testResult.message }}
          </n-alert>
          <p v-else class="hint">点击下方按钮测试图床连通性。测试失败也可以先进入系统，稍后在设置中调整。</p>
        </div>
        <div class="btn-row">
          <n-button :loading="testing" @click="onTest">测试连接</n-button>
          <n-button type="primary" @click="onFinish">进入系统</n-button>
        </div>
      </div>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useMessage } from 'naive-ui';
import { authApi, providerApi } from '@/api';
import type { ProviderSafeView, TestResult } from '@/api/types';
import { useAuthStore } from '@/stores/auth';
import { useProviderStore } from '@/stores/provider';
import ProviderForm from '@/components/ProviderForm.vue';

const auth = useAuthStore();
const providerStore = useProviderStore();
const router = useRouter();
const message = useMessage();

const currentStep = ref(1);
const loading = ref(false);
const testing = ref(false);

const username = ref('admin');
const password = ref('');
const password2 = ref('');

const savedProvider = ref<ProviderSafeView | null>(null);
const testResult = ref<TestResult | null>(null);

const skipPasswordStep = computed(() => !auth.authEnabled || auth.initialized);

async function onInitPassword(): Promise<void> {
  if (!username.value || username.value.length < 2) {
    message.warning('用户名至少 2 个字符');
    return;
  }
  if (password.value.length < 8) {
    message.warning('密码至少 8 位');
    return;
  }
  if (password.value !== password2.value) {
    message.warning('两次输入的密码不一致');
    return;
  }
  loading.value = true;
  try {
    await auth.initialize(username.value, password.value);
    await auth.login(username.value, password.value);
    currentStep.value = 2;
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    loading.value = false;
  }
}

function onProviderSaved(p: ProviderSafeView): void {
  savedProvider.value = p;
  currentStep.value = 3;
}

async function onTest(): Promise<void> {
  if (!savedProvider.value) return;
  testing.value = true;
  testResult.value = null;
  try {
    testResult.value = await providerApi.test(savedProvider.value.id);
  } catch (e) {
    testResult.value = { ok: false, message: (e as Error).message };
  } finally {
    testing.value = false;
  }
}

async function onFinish(): Promise<void> {
  await providerStore.load(true);
  void router.push({ name: 'home' });
}

onMounted(async () => {
  await auth.loadStatus(true);
  // 已初始化（补齐图床场景）则从第二步开始；桌面模式免认证同样
  if (skipPasswordStep.value) {
    currentStep.value = 2;
    // 免认证模式无 token，无需登录
    if (auth.authEnabled && auth.initialized && !auth.token) {
      void router.push({ name: 'login' });
    }
  }
});
</script>

<style scoped>
.page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-subtle);
  padding: 24px;
}

.card {
  width: 560px;
}

.title {
  font-size: 20px;
  font-weight: 700;
  margin-bottom: 24px;
}

.test-box {
  margin-bottom: 16px;
  min-height: 60px;
}

.hint {
  color: var(--text-2);
  font-size: 13px;
}

.btn-row {
  display: flex;
  gap: 12px;
  justify-content: flex-end;
}
</style>
