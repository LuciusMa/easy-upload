import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import DropZone from './DropZone.vue';

function imageFile(name: string): File {
  return new File(['x'], name, { type: 'image/jpeg' });
}

/** n-button 桩：渲染真实 button 并转发 click，便于触发文件夹选择逻辑 */
const ButtonStub = defineComponent({
  name: 'NButtonStub',
  emits: ['click'],
  setup(_, { slots, emit }) {
    return () => h('button', { onClick: () => emit('click') }, slots.default?.());
  },
});

function mountDropZone(clickableButtons = false) {
  return mount(DropZone, {
    global: {
      stubs: { 'n-button': clickableButtons ? ButtonStub : true },
    },
  });
}

function fakeDirectory(
  name: string,
  children: unknown[],
): { kind: 'directory'; name: string; values: () => AsyncIterableIterator<unknown> } {
  return {
    kind: 'directory',
    name,
    values: async function* () {
      yield* children;
    },
  };
}

function fakeFile(name: string, file: File): { kind: 'file'; name: string; getFile: () => Promise<File> } {
  return { kind: 'file', name, getFile: async () => file };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DropZone', () => {
  it('选择文件后按文件名发出 files 事件', async () => {
    const wrapper = mountDropZone();
    const input = wrapper.findAll('input[type="file"]')[0]!;
    const file = imageFile('cat.jpg');
    Object.defineProperty(input.element, 'files', {
      value: [file],
      configurable: true,
    });

    await input.trigger('change');

    const events = wrapper.emitted('files');
    expect(events).toHaveLength(1);
    expect(events![0]![0]).toEqual([{ file, relativePath: 'cat.jpg' }]);
  });

  it('选择文件夹时过滤非图片并使用 webkitRelativePath', async () => {
    const wrapper = mountDropZone();
    const input = wrapper.findAll('input[type="file"]')[1]!;
    const image = imageFile('cat.jpg');
    Object.defineProperty(image, 'webkitRelativePath', {
      value: 'photos/cat.jpg',
      configurable: true,
    });
    const text = new File(['x'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(text, 'webkitRelativePath', {
      value: 'photos/notes.txt',
      configurable: true,
    });
    Object.defineProperty(input.element, 'files', {
      value: [image, text],
      configurable: true,
    });

    await input.trigger('change');

    const events = wrapper.emitted('files');
    expect(events).toHaveLength(1);
    expect(events![0]![0]).toEqual([{ file: image, relativePath: 'photos/cat.jpg' }]);
  });

  it('选择文件夹优先使用 showDirectoryPicker，递归过滤并保留目录名', async () => {
    const cat = imageFile('cat.jpg');
    const dog = new File(['x'], 'dog.png', { type: 'image/png' });
    const notes = new File(['x'], 'notes.txt', { type: 'text/plain' });
    const root = fakeDirectory('photos', [
      fakeFile('cat.jpg', cat),
      fakeFile('notes.txt', notes),
      fakeDirectory('sub', [fakeFile('dog.png', dog)]),
    ]);
    const picker = vi.fn(async () => root);
    vi.stubGlobal('showDirectoryPicker', picker);

    const wrapper = mountDropZone(true);
    await wrapper.findAll('button')[1]!.trigger('click');
    await flushPromises();

    expect(picker).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('files')![0]![0]).toEqual([
      { file: cat, relativePath: 'photos/cat.jpg' },
      { file: dog, relativePath: 'photos/sub/dog.png' },
    ]);
  });

  it('showDirectoryPicker 不可用时回退到目录 input', async () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});

    const wrapper = mountDropZone(true);
    await wrapper.findAll('button')[1]!.trigger('click');
    await flushPromises();

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('files')).toBeUndefined();
  });

  it('拖拽进入与离开时切换 over 样式', async () => {
    const wrapper = mountDropZone();

    await wrapper.trigger('dragenter');
    expect(wrapper.classes()).toContain('over');

    await wrapper.trigger('dragleave');
    expect(wrapper.classes()).not.toContain('over');
  });
});
