import { createRouter, createWebHistory, type NavigationGuard } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useProviderStore } from '@/stores/provider';

const routes = [
  { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue'), meta: { public: true } },
  { path: '/onboarding', name: 'onboarding', component: () => import('@/views/OnboardingWizard.vue'), meta: { public: true } },
  {
    path: '/change-password',
    name: 'change-password',
    component: () => import('@/views/ForceChangePasswordView.vue'),
  },
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    children: [
      { path: '', name: 'home', component: () => import('@/views/HomeView.vue') },
      { path: 'gallery', name: 'gallery', component: () => import('@/views/GalleryView.vue') },
      { path: 'sync', name: 'sync', component: () => import('@/views/SyncView.vue') },
      { path: 'residuals', name: 'residuals', component: () => import('@/views/ResidualsView.vue') },
      { path: 'settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

/**
 * 路由守卫：
 * 1. 已登录时补全用户信息（刷新后恢复强制改密状态）
 * 2. authEnabled && !initialized → /onboarding（设密码）
 * 3. authEnabled && !token → /login
 * 4. 仍需修改初始密码 → /change-password
 * 5. 已登录但无可用图床 → /onboarding（配图床，从第二步开始）
 */
const guard: NavigationGuard = async (to) => {
  const auth = useAuthStore();

  // 后端可能还没起来（桌面端 sidecar 启动需要几秒），这里做重试
  let retries = 3;
  while (retries-- > 0) {
    try {
      await auth.loadStatus(true);
      break;
    } catch (e) {
      if (retries === 0) {
        // 彻底失败也不要让路由崩溃，显示 loading 页
        console.warn('[router] auth.status 最终失败:', e);
        return true;
      }
      // Network Error 大概率是后端还没 ready，等 800ms 重试
      const msg = (e as Error).message;
      if (msg.includes('Network Error') || msg.includes('Failed to fetch')) {
        await new Promise((r) => setTimeout(r, 800));
      } else {
        // 业务错误不需要重试
        break;
      }
    }
  }

  // 有 token 时先从后端确认强制改密状态，避免刷新页面绕过
  if (auth.authEnabled && auth.loggedIn && !auth.meLoaded) {
    try {
      await auth.loadMe();
    } catch {
      return { name: 'login' };
    }
  }

  if (to.meta.public) {
    // 强制改密期间不允许进入登录页/引导页等其他入口（无 token 时仍回登录页）
    if (auth.authEnabled && auth.loggedIn && auth.mustChangePassword) {
      return { name: 'change-password' };
    }
    // 已初始化且已登录时访问 onboarding 的"配图床"场景允许；登录页已登录则回首页
    if (to.name === 'login' && auth.loggedIn && auth.initialized) {
      return { name: 'home' };
    }
    if (to.name === 'onboarding' && auth.authEnabled && !auth.initialized) return true;
    if (to.name === 'onboarding') return true;
    return true;
  }

  if (auth.authEnabled && !auth.initialized) {
    return { name: 'onboarding' };
  }
  if (!auth.loggedIn) {
    return { name: 'login' };
  }
  if (auth.authEnabled && auth.mustChangePassword) {
    return to.name === 'change-password' ? true : { name: 'change-password' };
  }
  if (to.name === 'change-password') {
    return { name: 'home' };
  }

  const providerStore = useProviderStore();
  await providerStore.load().catch(() => {}); // provider 加载失败也不要阻塞
  if (!providerStore.hasProvider) {
    return { name: 'onboarding' };
  }
  return true;
};

router.beforeEach(guard);
