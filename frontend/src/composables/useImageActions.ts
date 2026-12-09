import { ref } from 'vue';
import { useDialog, useMessage } from 'naive-ui';
import { useRouter } from 'vue-router';
import { imageApi } from '@/api';
import type { ImageRecord } from '@/api/types';

/**
 * 图库图片操作：复制链接与删除。
 * 删除成功后通过 refresh 回调让调用方刷新图片与文件夹计数。
 */
export function useImageActions(refresh: () => void) {
  const message = useMessage();
  const dialog = useDialog();
  const router = useRouter();

  const copyDialogShow = ref(false);
  const copyTarget = ref<ImageRecord | null>(null);

  const deleteDialogShow = ref(false);
  const deleteTarget = ref<ImageRecord | null>(null);
  const deleting = ref(false);

  function openCopy(image: ImageRecord): void {
    copyTarget.value = image;
    copyDialogShow.value = true;
  }

  function openDelete(image: ImageRecord): void {
    deleteTarget.value = image;
    deleteDialogShow.value = true;
  }

  async function confirmDelete(): Promise<void> {
    const image = deleteTarget.value;
    if (!image || deleting.value) return;

    deleting.value = true;
    try {
      const result = await imageApi.remove(image.id);
      deleteDialogShow.value = false;
      refresh();

      if (result.residuals.length > 0) {
        dialog.warning({
          title: '删除完成，但有文件残留',
          content: `图片已从图库移除，仍有 ${result.residuals.length} 个文件留在图床上。可以稍后在「残留清理」中重试。`,
          positiveText: '去清理',
          negativeText: '稍后',
          onPositiveClick: () => {
            void router.push({ name: 'residuals' });
          },
        });
      } else {
        message.success('已删除');
      }
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      deleting.value = false;
    }
  }

  return {
    copyDialogShow,
    copyTarget,
    deleteDialogShow,
    deleteTarget,
    deleting,
    openCopy,
    openDelete,
    confirmDelete,
  };
}
