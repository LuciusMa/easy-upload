<template>
  <div class="page">
    <n-card class="card" title="修改初始密码">
      <n-alert type="warning" :bordered="false" style="margin-bottom: 16px">
        当前账号仍在使用初始密码，修改后才能继续使用系统。
      </n-alert>
      <n-form @submit.prevent="onSubmit">
        <n-form-item label="当前密码">
          <n-input v-model:value="oldPassword" type="password" show-password-on="click" />
        </n-form-item>
        <n-form-item label="新密码（至少 8 位）">
          <n-input v-model:value="newPassword" type="password" show-password-on="click" />
        </n-form-item>
        <n-form-item label="确认新密码">
          <n-input
            v-model:value="newPassword2"
            type="password"
            show-password-on="click"
            @keyup.enter="onSubmit"
          />
        </n-form-item>
        <n-button type="primary" block :loading="loading" @click="onSubmit">保存并继续</n-button>
      </n-form>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useMessage } from 'naive-ui';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const router = useRouter();
const message = useMessage();

const oldPassword = ref('');
const newPassword = ref('');
const newPassword2 = ref('');
const loading = ref(false);

async function onSubmit(): Promise<void> {
  if (!oldPassword.value) {
    message.warning('请输入当前密码');
    return;
  }
  if (newPassword.value.length < 8) {
    message.warning('新密码至少 8 位');
    return;
  }
  if (newPassword.value !== newPassword2.value) {
    message.warning('两次输入的新密码不一致');
    return;
  }
  loading.value = true;
  try {
    await auth.changePassword(oldPassword.value, newPassword.value);
    message.success('密码已修改');
    void router.push({ name: 'home' });
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.page {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-subtle);
}

.card {
  width: 400px;
}
</style>
