import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, type VNode } from 'vue';
import FolderTree from './FolderTree.vue';
import type { FolderTreeNode } from '@/api/types';

const nodes: FolderTreeNode[] = [
  {
    id: 1,
    name: 'a',
    remote_path: 'a',
    image_count: 2,
    children: [
      { id: 2, name: 'b', remote_path: 'a/b', image_count: 1, children: [] },
    ],
  },
];

const TreeStub = defineComponent({
  name: 'NTreeStub',
  props: {
    data: { type: Array, default: () => [] },
    nodeProps: { type: Function, default: () => ({}) },
  },
  setup(props) {
    const renderNode = (option: Record<string, unknown>): VNode => {
      const extra = (props.nodeProps as (p: unknown) => Record<string, unknown>)({ option });
      const children = (option.children as Record<string, unknown>[] | undefined) ?? [];
      return h(
        'div',
        { class: 'tree-node', 'data-key': option.key, ...extra },
        [String(option.label), ...children.map(renderNode)],
      );
    };
    return () => h('div', (props.data as Record<string, unknown>[]).map(renderNode));
  },
});

const DropdownStub = defineComponent({
  name: 'NDropdownStub',
  props: {
    show: { type: Boolean, default: false },
    options: { type: Array, default: () => [] },
  },
  emits: ['select'],
  setup(props, { emit }) {
    return () =>
      props.show
        ? h(
            'div',
            { class: 'menu' },
            (props.options as { label: string; key: string }[]).map((option) =>
              h(
                'button',
                {
                  class: 'menu-item',
                  onClick: () => emit('select', option.key),
                },
                option.label,
              ),
            ),
          )
        : null;
  },
});

function mountTree() {
  return mount(FolderTree, {
    props: { nodes, selected: null },
    global: {
      stubs: {
        NTree: TreeStub,
        NDropdown: DropdownStub,
        teleport: true,
      },
    },
  });
}

describe('FolderTree 右键菜单', () => {
  it('右键文件夹阻止浏览器默认菜单', () => {
    const wrapper = mountTree();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    wrapper.get('[data-key="a"]').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('右键「全部图片」阻止浏览器默认菜单', () => {
    const wrapper = mountTree();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    wrapper.get('.all-item').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('菜单包含删除文件夹，点击后抛出文件夹信息', async () => {
    const wrapper = mountTree();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    wrapper.get('[data-key="a/b"]').element.dispatchEvent(event);
    await nextTick();

    const deleteItem = wrapper
      .findAll('.menu-item')
      .find((item) => item.text() === '删除文件夹');
    expect(deleteItem).toBeTruthy();

    await deleteItem!.trigger('click');
    expect(wrapper.emitted('deleteFolder')?.[0]).toEqual([
      { id: 2, remotePath: 'a/b', name: 'b', imageCount: 1 },
    ]);
  });
});
