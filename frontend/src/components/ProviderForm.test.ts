import { describe, expect, it, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import type { ProviderSafeView } from '@/api/types';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@/api', () => ({
  providerApi: {
    create: mocks.create,
    update: mocks.update,
  },
}));

vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}));

import ProviderForm from './ProviderForm.vue';

const FormStub = defineComponent({
  name: 'NForm',
  setup(_, { slots }) {
    return () => h('form', slots.default?.());
  },
});

const FormItemStub = defineComponent({
  name: 'NFormItem',
  props: { label: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => h('div', [h('span', { class: 'label' }, props.label), slots.default?.()]);
  },
});

const InputStub = defineComponent({
  name: 'NInput',
  props: { value: { type: String, default: '' } },
  emits: ['update:value'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        value: props.value,
        onInput: (e: Event) =>
          emit('update:value', (e.target as HTMLInputElement).value),
      });
  },
});

const PlainStub = defineComponent({
  name: 'PlainStub',
  setup(_, { slots }) {
    return () => h('div', slots.default?.());
  },
});

const SwitchStub = defineComponent({
  name: 'NSwitch',
  props: { value: { type: Boolean, default: false } },
  emits: ['update:value'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        'data-testid': 'generate-derivatives-switch',
        type: 'checkbox',
        checked: props.value,
        onChange: (e: Event) =>
          emit('update:value', (e.target as HTMLInputElement).checked),
      });
  },
});

const provider: ProviderSafeView = {
  id: 1,
  provider_type: 'github',
  name: 'GitHub 主图床',
  is_active: true,
  settings: { owner: 'lucius', repo: 'image-bed', branch: 'main', cdnType: 'jsdelivr' },
  created_at: '2026-12-09 00:00:00',
  updated_at: '2026-12-09 00:00:00',
};

function mountForm(p: ProviderSafeView = provider) {
  mocks.update.mockResolvedValue({ ...p, name: `${p.name}-saved` });
  return mount(ProviderForm, {
    props: { provider: p },
    slots: {
      default: (slotProps: { submit: () => Promise<unknown> }) =>
        h(
          'button',
          {
            'data-testid': 'submit',
            onClick: () => {
              void slotProps.submit();
            },
          },
          '保存',
        ),
    },
    global: {
      stubs: {
        'n-form': FormStub,
        'n-form-item': FormItemStub,
        'n-input': InputStub,
        'n-radio-group': PlainStub,
        'n-radio-button': PlainStub,
        'n-grid': PlainStub,
        'n-form-item-gi': FormItemStub,
        'n-select': PlainStub,
        'n-switch': SwitchStub,
        'n-tooltip': PlainStub,
        GitHubProviderFields: true,
        R2ProviderFields: true,
      },
    },
  });
}

async function submit(wrapper: ReturnType<typeof mountForm>): Promise<void> {
  await wrapper.get('[data-testid="submit"]').trigger('click');
  await flushPromises();
}

function lastUpdateSettings(): Record<string, unknown> {
  const call = mocks.update.mock.calls[0] as [number, { settings: Record<string, unknown> }];
  return call[1].settings;
}

describe('ProviderForm 派生文件开关', () => {
  beforeEach(() => {
    mocks.update.mockReset();
    mocks.create.mockReset();
  });

  it('历史配置未设置开关时默认开启，提交时显式写入 true', async () => {
    const wrapper = mountForm();
    await nextTick();

    const toggle = wrapper.get('[data-testid="generate-derivatives-switch"]');
    expect((toggle.element as HTMLInputElement).checked).toBe(true);

    await submit(wrapper);
    expect(lastUpdateSettings().generateDerivatives).toBe(true);
  });

  it('关闭开关后提交 generateDerivatives=false', async () => {
    const wrapper = mountForm();
    await nextTick();

    await wrapper.get('[data-testid="generate-derivatives-switch"]').setValue(false);
    await submit(wrapper);

    expect(lastUpdateSettings().generateDerivatives).toBe(false);
  });

  it('编辑时回填已有的关闭状态', async () => {
    const wrapper = mountForm({
      ...provider,
      settings: { ...provider.settings, generateDerivatives: false },
    });
    await nextTick();

    const toggle = wrapper.get('[data-testid="generate-derivatives-switch"]');
    expect((toggle.element as HTMLInputElement).checked).toBe(false);
  });
});
