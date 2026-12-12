import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 只收集 *.test.ts；tests/integration/api.test.mjs 是需要启动后端的脚本，不参与单测
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/integration/**', 'node_modules/**'],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage: {
      provider: 'v8',
      all: true,
      include: ['src/**/*.ts'],
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: './coverage',
    },
  },
});
