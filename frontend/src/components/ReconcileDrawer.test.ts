import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import ReconcileDrawer from './ReconcileDrawer.vue';
import type { ReconcileReport } from '@/api/types';

function makeReport(legacy: number): ReconcileReport {
  return {
    providerConfigId: 1,
    scope: 'folder',
    folderPath: 'test',
    scannedObjects: 3,
    assetCount: 1,
    counts: {
      missing: 0,
      orphan: 0,
      foreign_original: 0,
      size_mismatch: 0,
      legacy_variant: legacy,
    },
    scopes: [
      {
        folderPath: 'test',
        counts: {
          missing: 0,
          orphan: 0,
          foreign_original: 0,
          size_mismatch: 0,
          legacy_variant: legacy,
        },
        items:
          legacy > 0
            ? [
                {
                  kind: 'legacy_variant',
                  key: 'test/a.webp',
                  assetId: 1,
                  originalName: 'a.png',
                },
              ]
            : [],
      },
    ],
  };
}

const DrawerStub = defineComponent({
  name: 'NDrawerStub',
  props: { show: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => (props.show ? h('div', [slots.default?.()]) : null);
  },
});

const DrawerContentStub = defineComponent({
  name: 'NDrawerContentStub',
  setup(_props, { slots }) {
    return () => h('div', [slots.default?.()]);
  },
});

const SpinStub = defineComponent({
  name: 'NSpinStub',
  setup(_props, { slots }) {
    return () => h('div', [slots.default?.()]);
  },
});

const EmptyStub = defineComponent({
  name: 'NEmptyStub',
  props: { description: { type: String, default: '' } },
  setup(props) {
    return () => h('div', props.description);
  },
});

const TagStub = defineComponent({
  name: 'NTagStub',
  setup(_props, { slots }) {
    return () => h('span', [slots.default?.()]);
  },
});

const AlertStub = defineComponent({
  name: 'NAlertStub',
  setup(_props, { slots }) {
    return () => h('div', [slots.default?.()]);
  },
});

const ButtonStub = defineComponent({
  name: 'NButtonStub',
  props: { loading: Boolean, type: String, size: String },
  emits: ['click'],
  setup(_props, { slots, emit, attrs }) {
    return () =>
      h('button', { ...attrs, onClick: () => emit('click') }, slots.default?.());
  },
});

function mountDrawer(report: ReconcileReport) {
  return mount(ReconcileDrawer, {
    props: { show: true, loading: false, adopting: false, report },
    global: {
      stubs: {
        NDrawer: DrawerStub,
        NDrawerContent: DrawerContentStub,
        NSpin: SpinStub,
        NEmpty: EmptyStub,
        NTag: TagStub,
        NAlert: AlertStub,
        NButton: ButtonStub,
      },
    },
  });
}

describe('ReconcileDrawer', () => {
  it('存在疑似历史派生时展示「纳入明细」按钮', () => {
    const wrapper = mountDrawer(makeReport(2));
    expect(wrapper.find('[data-testid="adopt-legacy-button"]').exists()).toBe(true);
  });

  it('没有疑似历史派生时不展示按钮', () => {
    const wrapper = mountDrawer(makeReport(0));
    expect(wrapper.find('[data-testid="adopt-legacy-button"]').exists()).toBe(false);
  });

  it('点击「纳入明细」向上抛出 adopt 事件', async () => {
    const wrapper = mountDrawer(makeReport(1));
    await wrapper.get('[data-testid="adopt-legacy-button"]').trigger('click');
    expect(wrapper.emitted('adopt')).toHaveLength(1);
  });
});
