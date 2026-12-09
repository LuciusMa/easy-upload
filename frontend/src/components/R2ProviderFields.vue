<template>
  <n-form-item v-if="isEdit && !changingCredentials" label="访问凭证">
    <div class="credential-kept">
      <span>Access Key / Secret / Account ID 已保存，出于安全不回显</span>
      <n-button
        text
        type="primary"
        size="tiny"
        @click="$emit('update:changingCredentials', true)"
      >
        更换凭证
      </n-button>
    </div>
  </n-form-item>

  <n-grid :cols="2" :x-gap="12">
    <template v-if="!isEdit || changingCredentials">
      <n-form-item-gi label="Access Key ID">
        <n-input v-model:value="credentials.accessKeyId" />
      </n-form-item-gi>
      <n-form-item-gi label="Secret Access Key">
        <n-input
          v-model:value="credentials.secretAccessKey"
          type="password"
          show-password-on="click"
        />
      </n-form-item-gi>
      <n-form-item-gi label="Account ID">
        <n-input v-model:value="credentials.accountId" />
      </n-form-item-gi>
    </template>
    <n-form-item-gi label="Bucket 名称">
      <n-input v-model:value="settings.bucket" />
    </n-form-item-gi>
    <n-form-item-gi label="自定义域名（可选）">
      <n-input v-model:value="settings.customDomain" placeholder="https://img.example.com" />
    </n-form-item-gi>
    <n-form-item-gi label="远程目录（可选）">
      <n-input v-model:value="settings.remoteDir" placeholder="images" />
    </n-form-item-gi>
  </n-grid>

  <div v-if="isEdit && changingCredentials" class="credential-hint-row">
    <n-button text size="tiny" @click="$emit('cancel')">取消更换</n-button>
  </div>
</template>

<script setup lang="ts">
import type { R2Settings } from '@/api/types';

defineProps<{
  settings: R2Settings;
  credentials: { accessKeyId: string; secretAccessKey: string; accountId: string };
  isEdit: boolean;
  changingCredentials: boolean;
}>();

defineEmits<{
  'update:changingCredentials': [value: boolean];
  cancel: [];
}>();
</script>

<style src="./providerForm.css"></style>
