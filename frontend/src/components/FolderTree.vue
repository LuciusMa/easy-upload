<template>
  <div class="folder-tree">
    <div
      class="all-item"
      :class="{ active: selected === null }"
      @click="select(null)"
      @contextmenu.prevent="openMenu($event, 'all')"
    >
      全部图片
    </div>
    <n-tree
      :data="treeData"
      :selected-keys="selectedKeys"
      :default-expanded-keys="expandedKeys"
      :node-props="nodeProps"
      block-node
      @update:selected-keys="onSelect"
    />
    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="menu.show"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      @select="onMenuSelect"
      @clickoutside="menu.show = false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { TreeOption } from 'naive-ui';
import type { FolderTreeNode } from '@/api/types';

const props = defineProps<{
  nodes: FolderTreeNode[];
  selected: string | null; // remote_path
}>();

interface FolderMenuTarget {
  id: number;
  remotePath: string;
  name: string;
  imageCount: number;
}

const emit = defineEmits<{
  select: [remotePath: string | null];
  /** folderPath 为 null 表示全部对账 */
  reconcile: [folderPath: string | null];
  deleteFolder: [folder: FolderMenuTarget];
}>();

interface FolderTreeOption extends TreeOption {
  folderId: number;
  folderName: string;
  folderImageCount: number;
}

function toTreeOptions(nodes: FolderTreeNode[]): TreeOption[] {
  return nodes.map((n) => {
    const option: FolderTreeOption = {
      key: n.remote_path,
      label: `${n.name} (${n.image_count})`,
      folderId: n.id,
      folderName: n.name,
      folderImageCount: n.image_count,
      children: n.children.length ? toTreeOptions(n.children) : undefined,
    };
    return option;
  });
}

const treeData = computed(() => toTreeOptions(props.nodes));
const expandedKeys = computed(() => props.nodes.map((n) => n.remote_path));

const selectedKeys = computed(() => (props.selected ? [props.selected] : []));

function select(path: string | null): void {
  emit('select', path);
}

function onSelect(keys: (string | number)[]): void {
  const key = keys[0];
  emit('select', typeof key === 'string' ? key : null);
}

const menu = reactive({
  show: false,
  x: 0,
  y: 0,
  target: 'all' as FolderMenuTarget | 'all',
});

const menuOptions = computed(() =>
  menu.target === 'all'
    ? [{ label: '全部对账', key: 'reconcile-all' }]
    : [
        { label: '对账此文件夹', key: 'reconcile' },
        {
          label: '删除文件夹',
          key: 'delete',
          props: { style: 'color: var(--danger)' },
        },
      ],
);

function openMenu(event: MouseEvent, target: FolderMenuTarget | 'all'): void {
  event.preventDefault();
  menu.target = target;
  menu.x = event.clientX;
  menu.y = event.clientY;
  menu.show = true;
}

function onMenuSelect(key: string): void {
  menu.show = false;
  if (key === 'reconcile-all') {
    emit('reconcile', null);
    return;
  }
  const target = menu.target;
  if (target === 'all') return;
  if (key === 'delete') {
    emit('deleteFolder', target);
    return;
  }
  emit('reconcile', target.remotePath);
}

const nodeProps = ({ option }: { option: TreeOption }) => {
  const node = option as FolderTreeOption;
  return {
    onContextmenu: (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      openMenu(event, {
        id: node.folderId,
        remotePath: String(option.key),
        name: node.folderName,
        imageCount: node.folderImageCount,
      });
    },
  };
};
</script>

<style scoped>
.folder-tree {
  font-size: 13px;
}

.all-item {
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  margin-bottom: 6px;
  font-weight: 600;
}

.all-item:hover {
  background: var(--bg-subtle);
}

.all-item.active {
  background: var(--bg-muted);
}
</style>
