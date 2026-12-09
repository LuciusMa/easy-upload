import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import DeleteConfirmDialog from './DeleteConfirmDialog.vue';
import type { ImageRecord } from '@/api/types';

function makeImage(): ImageRecord {
  return {
    id: 1,
    provider_config_id: 1,
    folder_id: null,
    original_name: 'cat.png',
    remote_key: 'images/cat.png',
    preview_remote_key: 'images/_previews/cat.webp',
    original_url: 'https://cdn.example.com/images/cat.png',
    preview_url: 'https://cdn.example.com/images/_previews/cat.webp',
    original_size: 100,
    preview_size: 10,
    content_type: 'image/png',
    width: 64,
    height: 64,
    folder_path: 'images',
    content_hash: null,
    tags: null,
    uploaded_at: '2026-12-09 00:00:00',
    last_synced_at: null,
    variants_generated: 1,
    created_at: '2026-12-09 00:00:00',
    updated_at: '2026-12-09 00:00:00',
  };
}

const ModalStub = defineComponent({
  name: 'NModalStub',
  props: { show: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => (props.show ? h('div', [slots.default?.(), slots.footer?.()]) : null);
  },
});

const InputStub = defineComponent({
  name: 'NInputStub',
  props: { value: { type: String, default: '' }, disabled: Boolean },
  emits: ['update:value'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        value: props.value,
        disabled: props.disabled,
        onInput: (e: Event) => emit('update:value', (e.target as HTMLInputElement).value),
      });
  },
});

const ButtonStub = defineComponent({
  name: 'NButtonStub',
  props: { disabled: Boolean, loading: Boolean, type: String, text: Boolean },
  emits: ['click'],
  setup(props, { slots, emit, attrs }) {
    return () =>
      h(
        'button',
        { ...attrs, disabled: props.disabled, onClick: () => emit('click') },
        slots.default?.(),
      );
  },
});

function mountDialog() {
  return mount(DeleteConfirmDialog, {
    props: { show: true, image: makeImage() },
    global: {
      stubs: {
        NModal: ModalStub,
        NInput: InputStub,
        NButton: ButtonStub,
        teleport: true,
      },
    },
  });
}

describe('DeleteConfirmDialog', () => {
  it('未输入「确认删除」时删除按钮不可用', () => {
    const wrapper = mountDialog();
    const button = wrapper.get('[data-testid="delete-confirm-button"]');
    expect(button.attributes('disabled')).toBeDefined();
  });

  it('输入错误文案不会触发删除', async () => {
    const wrapper = mountDialog();
    await wrapper.get('input').setValue('删除');
    await wrapper.get('[data-testid="delete-confirm-button"]').trigger('click');
    expect(wrapper.emitted('confirm')).toBeUndefined();
  });

  it('输入「确认删除」后点击触发 confirm', async () => {
    const wrapper = mountDialog();
    await wrapper.get('input').setValue('确认删除');
    const button = wrapper.get('[data-testid="delete-confirm-button"]');
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
  });

  it('展示全部待删除路径', () => {
    const wrapper = mountDialog();
    expect(wrapper.text()).toContain('images/cat.png');
    expect(wrapper.text()).toContain('images/cat.webp');
    expect(wrapper.text()).toContain('images/cat.avif');
    expect(wrapper.text()).toContain('images/_previews/cat.webp');
    expect(wrapper.text()).toContain('images/_previews/cat.avif');
  });
});
