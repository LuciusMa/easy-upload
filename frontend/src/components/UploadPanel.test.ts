import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}));

import UploadPanel from './UploadPanel.vue';
import type { UploadItem } from '@/composables/useUploader';

function item(overrides: Partial<UploadItem> = {}): UploadItem {
  return {
    key: `${Math.random()}`,
    file: new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
    relativePath: 'a.jpg',
    status: 'pending',
    progress: 0,
    ...overrides,
  };
}

const ButtonStub = defineComponent({
  name: 'NButtonStub',
  emits: ['click'],
  setup(_, { slots, emit, attrs }) {
    return () => h('button', { ...attrs, onClick: () => emit('click') }, slots.default?.());
  },
});

const ProgressStub = defineComponent({
  name: 'NProgressStub',
  props: { percentage: { type: Number, default: 0 } },
  setup(props) {
    return () => h('div', { class: 'progress-stub' }, `${props.percentage}%`);
  },
});

const TagStub = defineComponent({
  name: 'NTagStub',
  setup(_, { slots }) {
    return () => h('span', { class: 'tag-stub' }, slots.default?.());
  },
});

const TooltipStub = defineComponent({
  name: 'NTooltipStub',
  setup(_, { slots }) {
    return () => h('span', slots.default?.());
  },
});

const AlertStub = defineComponent({
  name: 'NAlertStub',
  setup(_, { slots }) {
    return () => h('div', { class: 'alert-stub' }, slots.default?.());
  },
});

const ScrollbarStub = defineComponent({
  name: 'NScrollbarStub',
  setup(_, { slots }) {
    return () => h('div', slots.default?.());
  },
});

const stubs = {
  'n-button': ButtonStub,
  'n-progress': ProgressStub,
  'n-tag': TagStub,
  'n-tooltip': TooltipStub,
  'n-alert': AlertStub,
  'n-scrollbar': ScrollbarStub,
};

function mountPanel(items: UploadItem[]) {
  return mount(UploadPanel, {
    props: { items },
    global: { stubs },
  });
}

describe('UploadPanel', () => {
  it('等待中的文件展示「等待上传」', () => {
    const wrapper = mountPanel([item()]);
    expect(wrapper.text()).toContain('等待上传');
  });

  it('上传中的文件展示进度条与百分比', () => {
    const wrapper = mountPanel([item({ status: 'uploading', progress: 35 })]);
    expect(wrapper.text()).toContain('上传中');
    expect(wrapper.text()).toContain('35%');
  });

  it('展示整体完成数与总进度', () => {
    const wrapper = mountPanel([
      item({ key: '1', status: 'done', progress: 100 }),
      item({ key: '2', status: 'uploading', progress: 50 }),
    ]);
    expect(wrapper.text()).toContain('已完成 1/2');
    expect(wrapper.text()).toContain('75%');
  });

  it('有进行中任务时提示切换页面不会中断上传', () => {
    const wrapper = mountPanel([item({ status: 'uploading', progress: 20 })]);
    expect(wrapper.text()).toContain('切换页面不会中断上传');
  });

  it('全部完成后不再展示离开提示', () => {
    const wrapper = mountPanel([item({ status: 'done', progress: 100 })]);
    expect(wrapper.text()).not.toContain('切换页面不会中断上传');
  });

  it('失败项点击重试会发出 retry 事件', async () => {
    const failed = item({ status: 'failed', progress: 0, error: '网络错误' });
    const wrapper = mountPanel([failed]);
    const retry = wrapper.findAll('button').find((b) => b.text() === '重试');
    expect(retry).toBeTruthy();

    await retry!.trigger('click');

    const events = wrapper.emitted('retry');
    expect(events).toHaveLength(1);
    expect(events![0]![0]).toEqual([failed]);
  });
});
