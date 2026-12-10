<template>
  <n-grid :cols="2" :x-gap="16" :y-gap="8">
    <n-form-item-gi v-if="isEdit && !changingCredentials" :span="2">
      <template #label>
        <ProviderFieldLabel
          label="访问凭证"
          hint="Access Key、Secret 与 Account ID 已保存，出于安全不回显。"
        />
      </template>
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
    </n-form-item-gi>

    <template v-if="!isEdit || changingCredentials">
      <n-form-item-gi>
        <template #label>
          <ProviderFieldLabel
            label="Access Key ID"
            hint="在 R2 API Token 创建时生成。"
          >
            <a class="label-link" :href="tokenHelpUrl" target="_blank" rel="noopener">
              如何获取？
            </a>
          </ProviderFieldLabel>
        </template>
        <n-input v-model:value="credentials.accessKeyId" />
      </n-form-item-gi>
      <n-form-item-gi>
        <template #label>
          <ProviderFieldLabel
            label="Secret Access Key"
            hint="仅在创建 Token 时显示一次，请妥善保存。"
          />
        </template>
        <n-input
          v-model:value="credentials.secretAccessKey"
          type="password"
          show-password-on="click"
        />
      </n-form-item-gi>
      <n-form-item-gi>
        <template #label>
          <ProviderFieldLabel
            label="Account ID"
            hint="Cloudflare 控制台右侧显示的 Account ID。"
          >
            <a class="label-link" :href="accountIdHelpUrl" target="_blank" rel="noopener">
              如何获取？
            </a>
          </ProviderFieldLabel>
        </template>
        <n-input v-model:value="credentials.accountId" />
      </n-form-item-gi>
    </template>

    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel
          label="Bucket 名称"
          hint="需与 R2 中的 Bucket 名称完全一致。"
        />
      </template>
      <n-input v-model:value="settings.bucket" />
    </n-form-item-gi>
    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel
          label="自定义域名（可选）"
          hint="推荐填写公开访问域名，否则生成的图片链接可能无法直接打开。"
        >
          <a class="label-link" :href="publicBucketHelpUrl" target="_blank" rel="noopener">
            公开访问设置
          </a>
        </ProviderFieldLabel>
      </template>
      <n-input v-model:value="settings.customDomain" placeholder="https://img.example.com" />
    </n-form-item-gi>
    <n-form-item-gi>
      <template #label>
        <ProviderFieldLabel label="远程目录（可选）" hint="可留空；建议填写 images。" />
      </template>
      <n-input v-model:value="settings.remoteDir" placeholder="images" />
    </n-form-item-gi>
  </n-grid>

  <div v-if="isEdit && changingCredentials" class="credential-hint-row">
    <n-button text size="tiny" @click="$emit('cancel')">取消更换</n-button>
  </div>
</template>

<script setup lang="ts">
import type { R2Settings } from '@/api/types';
import ProviderFieldLabel from './ProviderFieldLabel.vue';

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

const tokenHelpUrl = 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens';
const accountIdHelpUrl =
  'https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/';
const publicBucketHelpUrl = 'https://developers.cloudflare.com/r2/buckets/public-buckets/';
</script>

<style src="./providerForm.css"></style>
