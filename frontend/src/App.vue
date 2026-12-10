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
    textColorBase: '#1a1a1a',
    textColor1: '#1a1a1a',
    textColor2: '#5c5c5c',
    textColor3: '#767676',
    placeholderColor: '#a0a0a0',
    borderColor: '#ececec',
    dividerColor: '#ececec',
    hoverColor: '#f5f5f5',
  },
  Card: {
    borderColor: '#ececec',
  },
  Table: {
    thColor: '#fafafa',
    thTextColor: '#5c5c5c',
    borderColor: '#ececec',
  },
};
</script>
