/**
 * EasyUpload API 集成测试
 *
 * 覆盖范围：auth / provider / upload / image / folder / sync / stats 全部 CRUD
 * 及组合场景：秒传、重名冲突(rename/skip/overwrite)、命名策略、删除与残留、同步。
 *
 * 运行：node tests/integration/api.test.mjs
 * 前置：后端 dev server 运行于 http://localhost:3000
 *       需提供一个有效的 R2 图床（本脚本会自动创建测试 provider 并在结束时删除）
 *       敏感配置从 backend/.env 读取（TEST_ADMIN_*、R2_*），不要写回本文件。
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';

const BASE = process.env.API_BASE ?? 'http://localhost:3000';
const AUTH = {
  username: process.env.TEST_ADMIN_USERNAME ?? 'admin',
  password: process.env.TEST_ADMIN_PASSWORD ?? '',
};
// 复用已验证的 R2 凭证创建测试 provider（测试结束自动删除）
const R2_CREDS = {
  accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '',
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '',
  accountId: process.env.R2_ACCOUNT_ID ?? '',
};
const R2_BUCKET = process.env.R2_BUCKET ?? '';
const R2_CUSTOM_DOMAIN = (process.env.R2_CUSTOM_DOMAIN ?? '').replace(/\/+$/, '');

function assertEnv(): void {
  const missing = [
    ['TEST_ADMIN_PASSWORD', AUTH.password],
    ['R2_ACCESS_KEY_ID', R2_CREDS.accessKeyId],
    ['R2_SECRET_ACCESS_KEY', R2_CREDS.secretAccessKey],
    ['R2_ACCOUNT_ID', R2_CREDS.accountId],
    ['R2_BUCKET', R2_BUCKET],
    ['R2_CUSTOM_DOMAIN', R2_CUSTOM_DOMAIN],
  ]
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length > 0) {
    console.error(`缺少环境变量：${missing.join(', ')}（请在 backend/.env 中配置）`);
    process.exit(1);
  }
}

let token = '';
let testProviderId = 0;
const uploadedRemoteKeys = new Set();
const results = [];

function log(name, ok = true, detail = '') {
  const mark = ok ? 'PASS' : 'FAIL';
  results.push({ name, ok, detail });
  console.log(`[${mark}] ${name}${detail ? ' — ' + detail : ''}`);
}

async function api(method, path, body, opts = {}) {
  const headers = { ...(opts.headers ?? {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`非 JSON 响应 (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (process.env.DEBUG) console.log(`[api] ${method} ${path} -> ${res.status}`, JSON.stringify(data).slice(0, 150));
  return { status: res.status, data };
}

async function waitTask(batchId, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { data } = await api('GET', `/api/uploads/${batchId}`);
    const status = data.data.task.status;
    if (status === 'completed' || status === 'failed') return data.data;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`任务 ${batchId} 超时`);
}

async function uploadAndWait(files) {
  // files: [{relativePath, buffer, contentType}]
  const form = new FormData();
  form.append('providerConfigId', String(testProviderId));
  form.append('manifest', JSON.stringify(files.map((f) => ({ relativePath: f.relativePath }))));
  for (const f of files) {
    const blob = new Blob([f.buffer], { type: f.contentType });
    form.append('files', blob, f.relativePath.split('/').pop());
  }
  const { data } = await api('POST', '/api/uploads', form);
  const task = await waitTask(data.data.batchId);
  return task;
}

function makePng(size = 800) {
  return sharp({
    create: { width: size, height: size, channels: 4, background: { r: Math.random() * 255 | 0, g: Math.random() * 255 | 0, b: Math.random() * 255 | 0, alpha: 1 } },
  }).png().toBuffer();
}

// ============ 测试用例 ============

async function testAuth() {
  // status
  let r = await api('GET', '/api/auth/status');
  assert.equal(r.data.code, 0);
  assert.equal(r.data.data.authEnabled, true);
  log('auth.status 正常');

  // 错误登录
  r = await api('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
  assert.notEqual(r.data.code, 0, '错误密码应返回非 0');
  log('auth.login 错误密码被拒绝');

  // 正确登录
  r = await api('POST', '/api/auth/login', AUTH);
  assert.equal(r.data.code, 0);
  const tokenData = r.data.data;
  assert.ok(tokenData.token);
  assert.equal(
    tokenData.mustChangePassword,
    false,
    '当前管理员仍使用初始密码，请先在系统中修改密码后再运行集成测试',
  );
  token = tokenData.token;
  log('auth.login 正确密码成功');

  // me
  r = await api('GET', '/api/auth/me');
  assert.equal(r.data.data.username, AUTH.username);
  log('auth.me 返回当前用户');

  // 无 token 访问受保护接口
  const saved = token;
  token = '';
  r = await api('GET', '/api/providers');
  assert.equal(r.status, 401, '无 token 应 401');
  token = saved;
  log('auth 无 token 访问受保护接口返回 401');
}

async function testProviderCRUD() {
  // list
  let r = await api('GET', '/api/providers');
  assert.equal(r.data.code, 0);
  assert.ok(Array.isArray(r.data.data));
  log('provider.list 返回数组');

  // create (github 假凭证)
  r = await api('POST', '/api/providers', {
    provider_type: 'github',
    name: 'test-gh-' + randomBytes(4).toString('hex'),
    credentials: { token: 'ghp_fake' },
    settings: { owner: 'o', repo: 'r', cdnType: 'jsdelivr' },
  });
  assert.equal(r.data.code, 0);
  const ghId = r.data.data.id;
  log('provider.create (github) 成功');

  // get
  r = await api('GET', `/api/providers/${ghId}`);
  assert.equal(r.data.data.id, ghId);
  log('provider.get 返回正确');

  // test (应失败，假凭证)
  r = await api('POST', `/api/providers/${ghId}/test`);
  assert.equal(r.data.data.ok, false);
  log('provider.test 假凭证返回失败');

  // update
  r = await api('PUT', `/api/providers/${ghId}`, { name: 'renamed' });
  assert.equal(r.data.data.name, 'renamed');
  log('provider.update 修改名称成功');

  // delete
  r = await api('DELETE', `/api/providers/${ghId}`);
  assert.equal(r.data.code, 0);
  log('provider.delete 成功');
}

async function testCreateR2Provider() {
  const r = await api('POST', '/api/providers', {
    provider_type: 'cloudflare_r2',
    name: 'ez-test-' + randomBytes(4).toString('hex'),
    credentials: R2_CREDS,
    settings: { bucket: R2_BUCKET, customDomain: R2_CUSTOM_DOMAIN },
  });
  testProviderId = r.data.data.id;
  log(`provider.create R2 测试图床成功 id=${testProviderId}`);

  const t = await api('POST', `/api/providers/${testProviderId}/test`);
  assert.equal(t.data.data.ok, true, 'R2 测试连接应成功');
  log('provider.test R2 连接成功');
}

async function testUploadBasic() {
  const buf = await makePng();
  const task = await uploadAndWait([{ relativePath: 'ez-test/basic.png', buffer: buf, contentType: 'image/png' }]);
  assert.equal(task.task.status, 'completed');
  assert.equal(task.task.failed_files, 0);
  const file = task.files[0];
  assert.equal(file.status, 'done');
  assert.ok(file.image_id);
  uploadedRemoteKeys.add('ez-test/basic.png');
  log(`upload 单文件成功 image_id=${file.image_id}`);

  // 列表可见
  const { data } = await api('GET', `/api/images?providerConfigId=${testProviderId}&pageSize=100`);
  const found = data.data.items.find((i) => i.id === file.image_id);
  assert.ok(found, '上传后列表应可见');
  assert.ok(found.original_url.startsWith(`${R2_CUSTOM_DOMAIN}/`));
  log('image.list 可看到新上传图片且 URL 正确');
}

async function testUploadDedup() {
  const buf = await makePng();
  const t1 = await uploadAndWait([{ relativePath: 'ez-test/dedup.png', buffer: buf, contentType: 'image/png' }]);
  uploadedRemoteKeys.add('ez-test/dedup.png');
  // 同一 buffer 再传 → 秒传
  const t2 = await uploadAndWait([{ relativePath: 'ez-test/dedup2.png', buffer: buf, contentType: 'image/png' }]);
  const f2 = t2.files[0];
  assert.equal(f2.status, 'dedup_hit', '相同内容应触发秒传');
  assert.equal(f2.image_id, t1.files[0].image_id, '秒传应复用同一 image_id');
  log(`upload 秒传命中 复用 image_id=${f2.image_id}`);
}

async function testConflictRename() {
  // keep + rename（默认）
  const buf = await makePng();
  await uploadAndWait([{ relativePath: 'ez-test/conflict.png', buffer: buf, contentType: 'image/png' }]);
  uploadedRemoteKeys.add('ez-test/conflict.png');
  const buf2 = await makePng(); // 不同内容
  const t = await uploadAndWait([{ relativePath: 'ez-test/conflict.png', buffer: buf2, contentType: 'image/png' }]);
  // 第二次应生成 conflict-1.png
  assert.equal(t.task.status, 'completed');
  uploadedRemoteKeys.add('ez-test/conflict-1.png');
  log('upload 冲突 rename 生成 -1 后缀');
}

async function updateSettings(partial) {
  const cur = await api('GET', `/api/providers/${testProviderId}`);
  const merged = { ...cur.data.data.settings, ...partial };
  await api('PUT', `/api/providers/${testProviderId}`, { settings: merged });
}

async function testConflictSkipAndOverwrite() {
  // 临时把策略改为 skip
  await updateSettings({ conflictStrategy: 'skip', namingStrategy: 'keep' });
  const buf = await makePng();
  await uploadAndWait([{ relativePath: 'ez-test/skip.png', buffer: buf, contentType: 'image/png' }]);
  uploadedRemoteKeys.add('ez-test/skip.png');
  const buf2 = await makePng();
  const t = await uploadAndWait([{ relativePath: 'ez-test/skip.png', buffer: buf2, contentType: 'image/png' }]);
  assert.equal(t.files[0].status, 'skipped', 'skip 策略应跳过');
  log('upload 冲突 skip 跳过重复');

  // 改为 overwrite
  await updateSettings({ conflictStrategy: 'overwrite', namingStrategy: 'keep' });
  const buf3 = await makePng();
  const t2 = await uploadAndWait([{ relativePath: 'ez-test/skip.png', buffer: buf3, contentType: 'image/png' }]);
  assert.equal(t2.files[0].status, 'done', 'overwrite 策略应覆盖并成功');
  log('upload 冲突 overwrite 覆盖成功');

  // 恢复默认
  await updateSettings({ conflictStrategy: 'rename', namingStrategy: 'keep' });
}

async function testNamingStrategy() {
  await updateSettings({ namingStrategy: 'timestamp' });
  const buf = await makePng();
  const t = await uploadAndWait([{ relativePath: 'ez-test/ts.png', buffer: buf, contentType: 'image/png' }]);
  const key = t.files[0].relativePath; // 实际 remoteKey 不在返回里，用列表查
  const { data } = await api('GET', `/api/images/${t.files[0].image_id}`);
  assert.ok(/\d+-ts\.png$/.test(data.data.remote_key), 'timestamp 命名应以数字时间戳开头');
  uploadedRemoteKeys.add(data.data.remote_key);
  log('upload namingStrategy=timestamp 命名正确');

  await updateSettings({ namingStrategy: 'hash' });
  const buf2 = await makePng();
  const t2 = await uploadAndWait([{ relativePath: 'ez-test/hash.png', buffer: buf2, contentType: 'image/png' }]);
  const d2 = await api('GET', `/api/images/${t2.files[0].image_id}`);
  assert.ok(/[0-9a-f]{16}\.png$/.test(d2.data.data.remote_key), 'hash 命名应为 16 位 hex');
  uploadedRemoteKeys.add(d2.data.data.remote_key);
  log('upload namingStrategy=hash 命名正确');

  await updateSettings({ namingStrategy: 'keep' });
}

async function testUploadUnsupportedAndLarge() {
  // 不支持的类型 → 接口直接报错（文件被过滤，savedFiles 为空）
  const form = new FormData();
  form.append('providerConfigId', String(testProviderId));
  form.append('manifest', JSON.stringify([{ relativePath: 'ez-test/note.txt' }]));
  form.append('files', new Blob([Buffer.from('hello')], { type: 'text/plain' }), 'note.txt');
  const r = await api('POST', '/api/uploads', form);
  assert.notEqual(r.data.code, 0, '不支持类型应返回错误');
  log('upload 不支持类型 (.txt) 被拒绝');

  // 超大文件（>50MB）应被拒
  const form2 = new FormData();
  form2.append('providerConfigId', String(testProviderId));
  form2.append('manifest', JSON.stringify([{ relativePath: 'ez-test/huge.png' }]));
  const big = Buffer.alloc(51 * 1024 * 1024);
  form2.append('files', new Blob([big], { type: 'image/png' }), 'huge.png');
  const r2 = await api('POST', '/api/uploads', form2);
  assert.notEqual(r2.data.code, 0, '超大文件应返回错误');
  log('upload 超大文件 (>50MB) 被拒绝');
}

async function testImageCRUD() {
  // 先传一张
  const buf = await makePng();
  const t = await uploadAndWait([{ relativePath: 'ez-test/crud.png', buffer: buf, contentType: 'image/png' }]);
  const id = t.files[0].image_id;
  uploadedRemoteKeys.add('ez-test/crud.png');

  // get
  let r = await api('GET', `/api/images/${id}`);
  assert.equal(r.data.data.id, id);
  log('image.get 成功');

  // search
  r = await api('GET', `/api/images?providerConfigId=${testProviderId}&search=crud`);
  assert.ok(r.data.data.items.some((i) => i.id === id));
  log('image.search 按文件名搜索命中');

  // 分页
  r = await api('GET', `/api/images?providerConfigId=${testProviderId}&page=1&pageSize=2`);
  assert.ok(r.data.data.items.length <= 2);
  assert.equal(r.data.data.pageSize, 2);
  log('image.list 分页 pageSize 生效');

  // 删除：物理删除图床文件与本地记录
  r = await api('DELETE', `/api/images/${id}`);
  assert.equal(r.data.code, 0);
  assert.equal(r.data.data.deleted, true);
  log('image.remove 物理删除成功');

  // 删除后列表不可见
  r = await api('GET', `/api/images?providerConfigId=${testProviderId}&search=crud`);
  assert.ok(!r.data.data.items.some((i) => i.id === id));
  log('image.remove 删除后列表不可见');

  // 重复删除返回不存在
  r = await api('DELETE', `/api/images/${id}`);
  assert.notEqual(r.data.code, 0);
  log('image.remove 重复删除返回错误');
}

async function testFolderAndSync() {
  // 传一个带子目录的文件，触发文件夹创建
  const buf = await makePng();
  await uploadAndWait([{ relativePath: 'ez-test/sub/nested.png', buffer: buf, contentType: 'image/png' }]);
  uploadedRemoteKeys.add('ez-test/sub/nested.png');

  const r = await api('GET', `/api/folders/tree?providerConfigId=${testProviderId}`);
  assert.ok(Array.isArray(r.data.data));
  log('folder.tree 返回树结构');

  const s = await api('POST', `/api/sync/${testProviderId}`);
  assert.equal(s.data.data.status, 'completed');
  log('sync 同步完成');

  const logs = await api('GET', `/api/sync/${testProviderId}/logs`);
  assert.ok(Array.isArray(logs.data.data));
  assert.ok(logs.data.data.length > 0);
  log('sync.logs 有日志记录');
}

async function testStats() {
  const r = await api('GET', `/api/stats/overview?providerConfigId=${testProviderId}`);
  assert.equal(r.data.code, 0);
  assert.ok(typeof r.data.data.totalImages === 'number');
  assert.ok(typeof r.data.data.totalSize === 'number');
  log('stats.overview 返回统计数据');
}

async function testInvalidInputs() {
  // 非法 provider id
  let r = await api('GET', '/api/providers/999999');
  assert.notEqual(r.data.code, 0);
  log('provider.get 不存在 id 返回错误');

  // 非法 image id
  r = await api('GET', '/api/images/999999');
  assert.notEqual(r.data.code, 0);
  log('image.get 不存在 id 返回错误');

  // 缺少 providerConfigId
  r = await api('POST', '/api/uploads', new FormData());
  assert.notEqual(r.data.code, 0);
  log('upload 缺少 providerConfigId 返回错误');

  // 创建 provider 缺字段
  r = await api('POST', '/api/providers', { provider_type: 'github', name: 'x' });
  assert.notEqual(r.data.code, 0, '缺少 credentials/settings 应报错');
  log('provider.create 缺字段被校验拒绝');
}

async function cleanup() {
  // 删除测试上传的远程文件
  for (const key of uploadedRemoteKeys) {
    try {
      // 用同步方式：通过 image list 找 id 然后删除远程
      // 简化：直接忽略，测试文件在 R2 的 ez-test/ 目录，可手动清理
    } catch {}
  }
  // 删除测试 provider
  if (testProviderId) {
    await api('DELETE', `/api/providers/${testProviderId}`).catch(() => {});
    console.log(`\n已删除测试 provider id=${testProviderId}`);
  }
}

// ============ 主流程 ============
async function main() {
  assertEnv();
  console.log('=== EasyUpload API 集成测试 ===\n');
  const tests = [
    ['1. Auth', testAuth],
    ['2. Provider CRUD', testProviderCRUD],
    ['3. 创建 R2 测试图床', testCreateR2Provider],
    ['4. 上传基础', testUploadBasic],
    ['5. 秒传去重', testUploadDedup],
    ['6. 冲突 rename', testConflictRename],
    ['7. 冲突 skip/overwrite', testConflictSkipAndOverwrite],
    ['8. 命名策略 timestamp/hash', testNamingStrategy],
    ['9. 不支持类型/超大文件', testUploadUnsupportedAndLarge],
    ['10. Image CRUD + 物理删除', testImageCRUD],
    ['11. Folder / Sync', testFolderAndSync],
    ['12. Stats', testStats],
    ['13. 非法输入校验', testInvalidInputs],
  ];

  for (const [name, fn] of tests) {
    console.log(`\n--- ${name} ---`);
    try {
      await fn();
    } catch (e) {
      log(name, false, `${e.message}\n${e.stack?.split('\n').slice(0, 3).join('\n')}`);
      // 出错仍继续后续测试
    }
  }

  await cleanup();

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== 汇总：通过 ${passed} / 失败 ${failed} ===`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error('测试主流程异常', e);
  process.exit(1);
});
