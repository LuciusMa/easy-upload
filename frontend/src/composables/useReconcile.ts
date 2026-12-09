import { ref } from 'vue';
import { useMessage } from 'naive-ui';
import { reconcileApi } from '@/api';
import type { ReconcileReport } from '@/api/types';
import { useProviderStore } from '@/stores/provider';

/**
 * 图库对账：打开抽屉时拉取差异报告，采纳历史派生文件后重新对账并刷新列表。
 */
export function useReconcile(refresh: () => void) {
  const message = useMessage();
  const providerStore = useProviderStore();

  const show = ref(false);
  const loading = ref(false);
  const adopting = ref(false);
  const report = ref<ReconcileReport | null>(null);

  async function open(folderPath: string | null): Promise<void> {
    const id = providerStore.current?.id;
    if (!id) return;
    show.value = true;
    loading.value = true;
    report.value = null;
    try {
      report.value = await reconcileApi.run(id, folderPath ?? undefined);
    } catch (e) {
      message.error((e as Error).message);
      show.value = false;
    } finally {
      loading.value = false;
    }
  }

  async function adopt(): Promise<void> {
    const id = providerStore.current?.id;
    const current = report.value;
    if (!id || !current || adopting.value) return;
    const folderPath = current.folderPath === null ? undefined : current.folderPath;
    adopting.value = true;
    try {
      const result = await reconcileApi.adoptLegacy(id, folderPath);
      message.success(
        `已纳入 ${result.adoptedAssets} 条记录、${result.adoptedVariants} 个变种` +
          (result.skipped > 0 ? `，跳过 ${result.skipped} 条` : ''),
      );
      report.value = await reconcileApi.run(id, folderPath);
      refresh();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      adopting.value = false;
    }
  }

  return { show, loading, adopting, report, open, adopt };
}
