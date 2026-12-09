import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import UploadTaskCard from './UploadTaskCard.vue';
import type { UploadSummary } from '@/composables/useUploader';

const ProgressStub = defineComponent({
  name: 'NProgressStub',
  props: { percentage: { type: Number, default: 0 } },
  setup(props) {
    return () => h('div', { class: 'progress-stub' }, `${props.percentage}%`);
  },
});

const ButtonStub = defineComponent({
  name: 'NButtonStub',
  emits: ['click'],
  setup(_props, { slots, emit }) {
    return () => h('button', { onClick: () => emit('click') }, slots.default?.());
  },
});

function makeSummary(overrides: Partial<UploadSummary> = {}): UploadSummary {
  return { total: 3, active: 1, failed: 0, finished: 2, percent: 66, ...overrides };
}

function mountCard(summary: UploadSummary, currentName: string | null = 'album/a.png') {
  return mount(UploadTaskCard, {
    props: { summary, currentName },
    global: { stubs: { NProgress: ProgressStub, NButton: ButtonStub } },
  });
}

describe('UploadTaskCard', () => {
  it('展示上传进度与当前文件，点击查看队列触发 open', async () => {
    const wrapper = mountCard(makeSummary());

    expect(wrapper.text()).toContain('上传队列（3）');
    expect(wrapper.text()).toContain('已完成 2/3 · 66%');
    expect(wrapper.text()).toContain('正在上传：album/a.png');
    expect(wrapper.text()).toContain('请勿关闭应用');

    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('open')).toHaveLength(1);
  });

  it('没有进行中的上传但有失败项时，提示返回上传页重试', () => {
    const wrapper = mountCard(makeSummary({ active: 0, failed: 1, percent: 100 }), null);

    expect(wrapper.text()).toContain('1 个失败');
    expect(wrapper.text()).toContain('有文件上传失败，请返回上传页查看并重试。');
  });
});
