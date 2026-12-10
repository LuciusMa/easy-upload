import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import type { ImageRecord } from '@/api/types';

vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn() }),
}));

import CopyLinkDialog from './CopyLinkDialog.vue';

const ModalStub = defineComponent({
  name: 'NModal',
  props: { show: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => (props.show ? h('div', [slots.default?.()]) : null);
  },
});

const InputStub = defineComponent({
  name: 'NInput',
  props: { value: { type: String, default: '' } },
  setup(props) {
    return () => h('input', { value: props.value, readOnly: true });
  },
});

const ButtonStub = defineComponent({
  name: 'NButton',
  emits: ['click'],
  setup(_, { slots, emit }) {
    return () => h('button', { onClick: () => emit('click') }, slots.default?.());
  },
});

const AlertStub = defineComponent({
  name: 'NAlert',
  setup(_, { slots }) {
    return () => h('div', { class: 'alert' }, slots.default?.());
  },
});

const TagStub = defineComponent({
  name: 'NTag',
  setup(_, { slots }) {
    return () => h('span', { class: 'tag' }, slots.default?.());
  },
});

/** n-tooltip 只在悬停时展示内容，单测只渲染 trigger 便于断言图标状态 */
const TooltipStub = defineComponent({
  name: 'NTooltip',
  setup(_, { slots }) {
    return () => h('span', { class: 'tooltip' }, slots.trigger?.());
  },
});

const skippedDetails = JSON.stringify([
  { role: 'original', format: 'webp', key: '_derived/plain.png.webp', status: 'skipped', reason: '该图床已关闭派生文件' },
  { role: 'original', format: 'avif', key: '_derived/plain.png.avif', status: 'skipped', reason: '该图床已关闭派生文件' },
  { role: 'preview', format: 'webp', key: '_derived/plain.png.preview.webp', status: 'skipped', reason: '该图床已关闭派生文件' },
  { role: 'preview', format: 'avif', key: '_derived/plain.png.preview.avif', status: 'skipped', reason: '该图床已关闭派生文件' },
]);

const image: ImageRecord = {
  id: 1,
  provider_config_id: 1,
  folder_id: null,
  original_name: 'plain.png',
  remote_key: 'plain.png',
  preview_remote_key: 'plain.png',
  original_url: 'https://cdn.example.com/plain.png',
  preview_url: 'https://cdn.example.com/plain.png',
  original_size: 100,
  preview_size: 0,
  content_type: 'image/png',
  width: 64,
  height: 64,
  folder_path: '',
  content_hash: null,
  tags: null,
  uploaded_at: '2026-12-09 00:00:00',
  last_synced_at: null,
  variants_generated: 0,
  variant_details: skippedDetails,
  created_at: '2026-12-09 00:00:00',
  updated_at: '2026-12-09 00:00:00',
};

function mountDialog() {
  return mount(CopyLinkDialog, {
    props: { show: true, image },
    global: {
      stubs: {
        'n-modal': ModalStub,
        'n-input': InputStub,
        'n-button': ButtonStub,
        'n-alert': AlertStub,
        'n-tag': TagStub,
        'n-tooltip': TooltipStub,
        teleport: true,
      },
    },
  });
}

describe('CopyLinkDialog 关闭派生文件', () => {
  it('变体行标注未生成并禁用复制，仅保留原图可用', () => {
    const wrapper = mountDialog();
    const values = wrapper
      .findAll('input')
      .map((input) => (input.element as HTMLInputElement).value);

    expect(values.some((value) => value.includes('plain.png'))).toBe(true);
    expect(wrapper.text()).toContain('原图 WebP');
    expect(wrapper.text()).toContain('原图 AVIF');
    // 四个变体都是 skipped，状态改为图标 + 悬停提示，用 aria-label 断言
    expect(
      wrapper.find('[aria-label="未生成（图床可能已关闭派生文件）"]').exists(),
    ).toBe(true);
    expect(wrapper.text()).toContain('仅提供原图链接');

    const variantRow = wrapper
      .findAll('.link-row')
      .find((row) => row.find('.label-text').text() === '原图 WebP')!;
    expect(variantRow.find('button').attributes('disabled')).toBeDefined();

    const originalRow = wrapper
      .findAll('.link-row')
      .find((row) => row.find('.label-text').text() === '原图')!;
    expect(originalRow.find('button').attributes('disabled')).toBeUndefined();
  });
});
