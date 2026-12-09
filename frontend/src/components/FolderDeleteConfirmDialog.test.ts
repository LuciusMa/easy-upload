import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import FolderDeleteConfirmDialog from './FolderDeleteConfirmDialog.vue';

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
  return mount(FolderDeleteConfirmDialog, {
    props: {
      show: true,
      folder: { id: 5, name: 'album', remotePath: 'album/2026', imageCount: 12 },
    },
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

describe('FolderDeleteConfirmDialog', () => {
  it('展示文件夹路径与预计图片数', () => {
    const wrapper = mountDialog();
    expect(wrapper.text()).toContain('album/2026');
    expect(wrapper.text()).toContain('预计 12 张图片（含子文件夹）');
  });

  it('未输入「确认删除」时不能提交', async () => {
    const wrapper = mountDialog();
    const button = wrapper.get('[data-testid="folder-delete-confirm-button"]');
    expect(button.attributes('disabled')).toBeDefined();

    await wrapper.get('input').setValue('确认');
    await button.trigger('click');
    expect(wrapper.emitted('confirm')).toBeUndefined();
  });

  it('输入「确认删除」后触发 confirm', async () => {
    const wrapper = mountDialog();
    await wrapper.get('input').setValue('确认删除');
    const button = wrapper.get('[data-testid="folder-delete-confirm-button"]');
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
  });
});
