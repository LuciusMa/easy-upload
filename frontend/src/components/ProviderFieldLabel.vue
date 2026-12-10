<template>
  <span class="field-label">
    <span>{{ label }}</span>
    <n-tooltip v-if="hint" trigger="hover" placement="top">
      <template #trigger>
        <span class="field-label__help" tabindex="0" :aria-label="hint">?</span>
      </template>
      <span class="field-label__tip">{{ hint }}</span>
    </n-tooltip>
    <slot />
  </span>
</template>

<script setup lang="ts">
defineProps<{
  label: string;
  hint?: string;
}>();
</script>

<style scoped>
.field-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.field-label__help {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1;
  cursor: help;
}

.field-label__help:hover,
.field-label__help:focus {
  border-color: var(--text-1);
  color: var(--text-1);
  outline: none;
}

.field-label__tip {
  display: block;
  max-width: 260px;
  line-height: 1.6;
}
</style>
