<template>
  <div class="page">
    <div class="header">
      <h2>设置</h2>
    </div>

    <!-- 图床配置 -->
    <n-card title="图床配置" style="margin-bottom: 24px">
      <template #header-extra>
        <n-button size="small" type="primary" @click="onCreate">新增图床</n-button>
      </template>
      <n-table :bordered="false" size="small" :single-line="false">
        <thead>
          <tr>
            <th>名称</th>
            <th>类型</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in providerStore.providers" :key="p.id">
            <td>{{ p.name }}</td>
            <td>{{ p.provider_type === 'github' ? 'GitHub' : 'Cloudflare R2' }}</td>
            <td>
              <n-tag size="small" :type="p.is_active ? 'success' : 'default'">
                {{ p.is_active ? '启用' : '停用' }}
              </n-tag>
            </td>
            <td>
              <div class="ops">
                <n-button size="tiny" text :loading="testingId === p.id" @click="onTest(p)">测试</n-button>
                <n-button size="tiny" text type="primary" @click="onEdit(p)">编辑</n-button>
                <n-button size="tiny" text @click="onToggle(p)">{{ p.is_active ? '停用' : '启用' }}</n-button>
                <n-button size="tiny" text type="error" @click="onDelete(p)">删除</n-button>
              </div>
            </td>
          </tr>
          <tr v-if="providerStore.providers.length === 0">
            <td colspan="4" class="empty-cell">暂无图床配置</td>
          </tr>
        </tbody>
      </n-table>
    </n-card>

    <!-- 修改密码 -->
    <n-card v-if="auth.authEnabled" title="修改密码">
      <n-form style="max-width: 360px" @submit.prevent>
        <n-form-item label="当前密码">
          <n-input v-model:value="oldPassword" type="password" show-password-on="click" />
        </n-form-item>
        <n-form-item label="新密码（至少 8 位）">
          <n-input v-model:value="newPassword" type="password" show-password-on="click" />
        </n-form-item>
        <n-form-item label="确认新密码">
          <n-input v-model:value="newPassword2" type="password" show-password-on="click" />
        </n-form-item>
        <n-button type="primary" :loading="changingPwd" @click="onChangePassword">保存</n-button>
      </n-form>
    </n-card>

    <!-- 新增/编辑弹窗 -->
    <n-modal
      v-model:show="formShow"
      preset="card"
      :title="editingProvider ? '编辑图床' : '新增图床'"
      :style="{ width: '780px', maxWidth: '92vw' }"
      content-style="flex: 0 0 504px; height: 504px; max-height: calc(100vh - 96px); overflow-y: auto"
    >
      <ProviderForm :key="formKey" :provider="editingProvider" @saved="onSaved">
        <template #default="{ submit, loading }">
          <div class="modal-btns">
            <n-button :disabled="testingId !== null" @click="formShow = false">取消</n-button>
            <n-button
              type="primary"
              :loading="loading || testingId !== null"
              @click="submit"
            >
              保存并测试
            </n-button>
          </div>
        </template>
      </ProviderForm>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useDialog, useMessage } from 'naive-ui';
import { providerApi } from '@/api';
import type { ProviderSafeView } from '@/api/types';
import ProviderForm from '@/components/ProviderForm.vue';
import { useAuthStore } from '@/stores/auth';
import { useProviderStore } from '@/stores/provider';

const auth = useAuthStore();
const providerStore = useProviderStore();
const message = useMessage();
const dialog = useDialog();

const formShow = ref(false);
const editingProvider = ref<ProviderSafeView | null>(null);
const formKey = ref(0);
const testingId = ref<number | null>(null);

const oldPassword = ref('');
const newPassword = ref('');
const newPassword2 = ref('');
const changingPwd = ref(false);

function onCreate(): void {
  editingProvider.value = null;
  formKey.value += 1;
  formShow.value = true;
}

function onEdit(p: ProviderSafeView): void {
  editingProvider.value = p;
  formKey.value += 1;
  formShow.value = true;
}

async function onSaved(p: ProviderSafeView): Promise<void> {
  const isCreate = !editingProvider.value;
  testingId.value = p.id;
  try {
    const result = await providerApi.test(p.id);
    if (result.ok) {
      formShow.value = false;
      await providerStore.load(true);
      message.success('连接成功，图床已可用');
      return;
    }
    // 新建的图床测试不通过时直接回滚，避免留下无效配置
    if (isCreate) await removeCreated(p.id);
    message.error(result.message);
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    testingId.value = null;
  }
}

/** 删除测试未通过的新建配置，并刷新列表 */
async function removeCreated(id: number): Promise<void> {
  try {
    await providerApi.remove(id);
  } catch {
    message.warning('测试未通过，自动清理失败，请手动删除该配置');
  }
  await providerStore.load(true);
}

async function onTest(p: ProviderSafeView): Promise<void> {
  testingId.value = p.id;
  try {
    const result = await providerApi.test(p.id);
    if (result.ok) {
      message.success(result.message);
    } else {
      message.error(result.message);
    }
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    testingId.value = null;
  }
}

async function onToggle(p: ProviderSafeView): Promise<void> {
  try {
    await providerApi.update(p.id, { is_active: !p.is_active });
    await providerStore.load(true);
    message.success(p.is_active ? '已停用' : '已启用');
  } catch (e) {
    message.error((e as Error).message);
  }
}

function onDelete(p: ProviderSafeView): void {
  dialog.warning({
    title: '删除图床配置',
    content: `确定删除「${p.name}」？已上传图片的本地记录仍会保留，但将无法再上传到该图床。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await providerApi.remove(p.id);
        await providerStore.load(true);
        message.success('已删除');
      } catch (e) {
        message.error((e as Error).message);
      }
    },
  });
}

async function onChangePassword(): Promise<void> {
  if (newPassword.value.length < 8) {
    message.warning('新密码至少 8 位');
    return;
  }
  if (newPassword.value !== newPassword2.value) {
    message.warning('两次输入的新密码不一致');
    return;
  }
  changingPwd.value = true;
  try {
    await auth.changePassword(oldPassword.value, newPassword.value);
    message.success('密码已修改');
    oldPassword.value = '';
    newPassword.value = '';
    newPassword2.value = '';
  } catch (e) {
    message.error((e as Error).message);
  } finally {
    changingPwd.value = false;
  }
}

onMounted(async () => {
  await providerStore.load(true);
});
</script>

<style scoped>
.page {
  padding: 24px 32px;
  max-width: 1120px;
  margin: 0 auto;
}

.header h2 {
  margin: 0 0 16px;
  font-size: 20px;
}

.empty-cell {
  text-align: center;
  color: var(--text-3);
}

.ops {
  display: flex;
  gap: 10px;
}

.modal-btns {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
</style>
