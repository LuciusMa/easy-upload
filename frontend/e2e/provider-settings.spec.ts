import { expect, test } from '@playwright/test';
import { loginAs, mockCommonApi, ok, provider } from './fixtures';

const CREATED = provider({ id: 2, name: '我的 GitHub 图床' });

test.describe('图床配置引导', () => {
  test('展示 Token 获取链接，粘贴仓库地址自动拆分并保存测试成功', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    let deleted = false;
    await page.route('**/api/providers/*', (route) => {
      if (route.request().method() === 'DELETE') {
        deleted = true;
        return route.fulfill(ok(null));
      }
      return route.fallback();
    });
    await page.route('**/api/providers', (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill(ok(CREATED));
      }
      return route.fallback();
    });
    await page.route('**/api/providers/*/test', (route) =>
      route.fulfill(ok({ ok: true, message: '连接成功' })),
    );

    await page.goto('/settings');
    await page.getByRole('button', { name: '新增图床' }).click();

    await expect(page.getByRole('link', { name: '如何获取？' })).toBeVisible();
    await expect(page.getByText('保存并测试', { exact: true })).toBeVisible();

    await page.getByPlaceholder('例如：我的 GitHub 图床').fill('我的 GitHub 图床');
    await page.getByPlaceholder('ghp_xxxxxxxx').fill('ghp_test');
    await page
      .getByPlaceholder('your-name')
      .fill('https://github.com/lucius/image-bed');

    const ownerInput = page.getByPlaceholder('your-name');
    const repoInput = page.getByPlaceholder('image-bed');
    await expect(ownerInput).toHaveValue('lucius');
    await expect(repoInput).toHaveValue('image-bed');

    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('连接成功，图床已可用')).toBeVisible();
    await expect(page.getByPlaceholder('例如：我的 GitHub 图床')).toHaveCount(0);
    expect(deleted).toBe(false);
  });

  test('测试失败时回滚新建配置并保留弹窗', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    let deleted = false;
    await page.route('**/api/providers/*', (route) => {
      if (route.request().method() === 'DELETE') {
        deleted = true;
        return route.fulfill(ok(null));
      }
      return route.fallback();
    });
    await page.route('**/api/providers', (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill(ok(CREATED));
      }
      return route.fallback();
    });
    await page.route('**/api/providers/*/test', (route) =>
      route.fulfill(ok({ ok: false, message: '分支「main」不存在，请检查分支名' })),
    );

    await page.goto('/settings');
    await page.getByRole('button', { name: '新增图床' }).click();

    await page.getByPlaceholder('例如：我的 GitHub 图床').fill('我的 GitHub 图床');
    await page.getByPlaceholder('ghp_xxxxxxxx').fill('ghp_test');
    await page.getByPlaceholder('your-name').fill('lucius');
    await page.getByPlaceholder('image-bed').fill('image-bed');

    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('分支「main」不存在，请检查分支名')).toBeVisible();
    await expect(page.getByPlaceholder('例如：我的 GitHub 图床')).toBeVisible();
    expect(deleted).toBe(true);
  });

  test('新建图床可关闭派生文件并随设置提交', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page);

    let postBody: Record<string, unknown> | null = null;
    await page.route('**/api/providers', (route) => {
      if (route.request().method() === 'POST') {
        postBody = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill(ok(CREATED));
      }
      return route.fallback();
    });
    await page.route('**/api/providers/*/test', (route) =>
      route.fulfill(ok({ ok: true, message: '连接成功' })),
    );

    await page.goto('/settings');
    await page.getByRole('button', { name: '新增图床' }).click();

    await page.getByPlaceholder('例如：我的 GitHub 图床').fill('纯图床');
    await page.getByPlaceholder('ghp_xxxxxxxx').fill('ghp_test');
    await page.getByPlaceholder('your-name').fill('lucius');
    await page.getByPlaceholder('image-bed').fill('image-bed');

    await page.getByTestId('generate-derivatives-switch').click();
    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('连接成功，图床已可用')).toBeVisible();
    const settings = (postBody as unknown as { settings: { generateDerivatives?: boolean } }).settings;
    expect(settings.generateDerivatives).toBe(false);
  });
});

test.describe('编辑图床凭证安全', () => {
  test('编辑 GitHub 不主动更换 Token 时不提交凭证', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page, {
      providers: [
        provider({
          id: 1,
          name: 'GitHub 主图床',
          settings: { owner: 'lucius', repo: 'image-bed', branch: 'main', cdnType: 'jsdelivr' },
        }),
      ],
    });

    let putBody: Record<string, unknown> | null = null;
    await page.route('**/api/providers/*', (route) => {
      if (route.request().method() === 'PUT') {
        putBody = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill(ok(provider({ id: 1, name: 'GitHub 改名' })));
      }
      return route.fallback();
    });
    await page.route('**/api/providers/*/test', (route) =>
      route.fulfill(ok({ ok: true, message: '连接成功' })),
    );

    await page.goto('/settings');
    await page.getByRole('button', { name: '编辑' }).click();

    await expect(page.getByText('已保存，出于安全不回显')).toBeVisible();
    await expect(page.getByPlaceholder('ghp_xxxxxxxx')).toHaveCount(0);

    await page.getByPlaceholder('例如：我的 GitHub 图床').fill('GitHub 改名');
    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('连接成功，图床已可用')).toBeVisible();
    expect(putBody).not.toBeNull();
    expect((putBody as Record<string, unknown>).credentials).toBeUndefined();
  });

  test('编辑 GitHub 主动更换 Token 才提交新凭证', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page, {
      providers: [
        provider({
          id: 1,
          name: 'GitHub 主图床',
          settings: { owner: 'lucius', repo: 'image-bed', branch: 'main', cdnType: 'jsdelivr' },
        }),
      ],
    });

    let putBody: Record<string, unknown> | null = null;
    await page.route('**/api/providers/*', (route) => {
      if (route.request().method() === 'PUT') {
        putBody = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill(ok(provider({ id: 1 })));
      }
      return route.fallback();
    });
    await page.route('**/api/providers/*/test', (route) =>
      route.fulfill(ok({ ok: true, message: '连接成功' })),
    );

    await page.goto('/settings');
    await page.getByRole('button', { name: '编辑' }).click();
    await page.getByRole('button', { name: '更换 Token' }).click();
    await page.getByPlaceholder('ghp_xxxxxxxx').fill('ghp_new_token');
    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('连接成功，图床已可用')).toBeVisible();
    expect((putBody as Record<string, unknown>).credentials).toEqual({ token: 'ghp_new_token' });
  });

  test('编辑 R2 更换凭证必须完整填写三项', async ({ page }) => {
    await loginAs(page);
    await mockCommonApi(page, {
      providers: [
        provider({
          id: 3,
          provider_type: 'cloudflare_r2',
          name: 'R2 图床',
          settings: { bucket: 'img' },
        }),
      ],
    });

    let putCalled = false;
    await page.route('**/api/providers/*', (route) => {
      if (route.request().method() === 'PUT') {
        putCalled = true;
        return route.fulfill(ok(provider({ id: 3, provider_type: 'cloudflare_r2' })));
      }
      return route.fallback();
    });
    await page.route('**/api/providers/*/test', (route) =>
      route.fulfill(ok({ ok: true, message: '连接成功' })),
    );

    await page.goto('/settings');
    await page.getByRole('button', { name: '编辑' }).click();
    await expect(
      page.getByText('Access Key / Secret / Account ID 已保存，出于安全不回显'),
    ).toBeVisible();

    await page.getByRole('button', { name: '更换凭证' }).click();
    const credentialInput = (label: string) =>
      page.locator('.n-form-item').filter({ hasText: label }).locator('input');

    await credentialInput('Account ID').fill('account-only');
    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('请填写 Access Key ID、Secret Access Key')).toBeVisible();
    expect(putCalled).toBe(false);

    await credentialInput('Access Key ID').fill('ak');
    await credentialInput('Secret Access Key').fill('sk');
    await page.getByRole('button', { name: '保存并测试' }).click();

    await expect(page.getByText('连接成功，图床已可用')).toBeVisible();
    expect(putCalled).toBe(true);
  });
});
