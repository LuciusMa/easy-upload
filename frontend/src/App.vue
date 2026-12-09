<template>
  <n-config-provider :locale="zhCN" :date-locale="dateZhCN" :theme-overrides="themeOverrides">
    <n-message-provider>
      <n-dialog-provider>
        <router-view />
      </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import { zhCN, dateZhCN } from 'naive-ui';

// 白底黑字极简主题
const themeOverrides = {
  common: {
    primaryColor: '#1a1a1a',
    primaryColorHover: '#333333',
    primaryColorPressed: '#000000',
    borderRadius: '6px',
  },
};
</script>
