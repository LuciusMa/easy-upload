/**
 * EasyUpload Monkey 测试
 *
 * 随机化输入压测：随机端点 + 随机参数 + 随机请求体，断言服务不崩溃、
 * 响应结构合法、无 5xx。用于发现边界输入导致的崩溃或信息泄露。
 *
 * 运行：node tests/monkey/monkey.mjs [轮数]
 * 前置：后端运行于 http://localhost:3000
 */
import { randomBytes, randomInt } from 'node:crypto';

const BASE = process.env.API_BASE ?? 'http://localhost:3000';
const ROUNDS = Number(process.argv[2] ?? 300);
const AUTH = { username: 'admin', password: 'test-admin-123' };

const stats = { total: 0, ok: 0, businessErr: 0, serverErr: 0, malformed: 0, crash: 0 };
const failures = [];

// ---------- 随机数据生成器 ----------
const SPECIAL = ['', 'null', 'undefined', 'true', 'false', '0', '[]', '{}', '\x00', '\n', "'", '"', '<script>', '../../etc/passwd', '💥', 'αβγ', '🤔'];
function randStr(len = 16) {
  return randomBytes(len).toString('hex');
}
function pick(arr) {
  return arr[randomInt(0, arr.length)];
}
function randBool() {
  return Math.random() < 0.5;
}
function maybe(fn, p = 0.5) {
  return Math.random() < p ? fn() : undefined;
}

function randomScalar() {
  const r = Math.random();
  if (r < 0.2) return pick(SPECIAL);
  if (r < 0.35) return randStr(randomInt(1, 64));
  if (r < 0.45) return String(randomInt(0, 1e9));
  if (r < 0.5) return '';
  if (r < 0.6) return null;
  if (r < 0.7) return randStr(randomInt(200, 2000)); // 超长
  if (r < 0.8) return pick([true, false, 0, -1, 3.14, [], {}]);
  if (r < 0.9) return { [randStr(4)]: randStr(8) };
  return randStr(randomInt(1, 8));
}

function randomBody() {
  // 随机决定 body 形态
  const mode = Math.random();
  if (mode < 0.3) return undefined;
  if (mode < 0.45) return null;
  if (mode < 0.6) return { [randStr(4)]: randomScalar() };
  if (mode < 0.75) {
    const obj = {};
    for (let i = 0; i < randomInt(1, 6); i++) obj[randStr(randomInt(1, 20))] = randomScalar();
    return obj;
  }
  if (mode < 0.85) return [randomScalar(), randomScalar()];
  if (mode < 0.92) return randomScalar(); // 非对象 body
  return JSON.stringify({ [randStr(4)]: randStr(8) }); // 字符串 body
}

// ---------- 端点池 ----------
function buildEndpoints(validProviderId) {
  const ids = [validProviderId, randomInt(1, 999999), 0, -1, 'abc', '', randStr(32)];
  const randId = () => pick(ids);
  const randBatch = () => pick([randStr(36), randStr(8), '', 'not-a-uuid', randomInt(1, 99999)]);

  return [
    { method: 'GET', path: '/api/auth/status', auth: 'optional' },
    { method: 'POST', path: '/api/auth/login', auth: 'none' },
    { method: 'GET', path: '/api/auth/me', auth: 'require' },
    { method: 'POST', path: '/api/auth/change-password', auth: 'require' },
    { method: 'GET', path: '/api/providers', auth: 'require' },
    { method: 'POST', path: '/api/providers', auth: 'require' },
    { method: 'GET', path: `/api/providers/${randId()}`, auth: 'require' },
    { method: 'PUT', path: `/api/providers/${randId()}`, auth: 'require' },
    { method: 'DELETE', path: `/api/providers/${randId()}`, auth: 'require' },
    { method: 'POST', path: `/api/providers/${randId()}/test`, auth: 'require' },
    { method: 'GET', path: '/api/images', auth: 'require' },
    { method: 'GET', path: `/api/images/${randId()}`, auth: 'require' },
    { method: 'DELETE', path: `/api/images/${randId()}`, auth: 'require' },
    { method: 'GET', path: '/api/deletion-residuals', auth: 'require' },
    { method: 'POST', path: '/api/deletion-residuals/retry', auth: 'require' },
    { method: 'GET', path: '/api/folders/tree', auth: 'require' },
    { method: 'POST', path: `/api/sync/${randId()}`, auth: 'require' },
    { method: 'GET', path: `/api/sync/${randId()}/logs`, auth: 'require' },
    { method: 'GET', path: '/api/stats/overview', auth: 'require' },
    { method: 'GET', path: `/api/uploads/${randBatch()}`, auth: 'require' },
    // 故意错误的路径
    { method: 'GET', path: `/api/${randStr(8)}`, auth: 'optional' },
    { method: 'POST', path: `/api/providers/${randId()}/${randStr(6)}`, auth: 'require' },
  ];
}

// ---------- 执行 ----------
async function runRound(endpoints, token) {
  stats.total++;
  const ep = pick(endpoints);
  const headers = {};
  // 随机选择 token：合法 / 非法 / 无
  const tr = Math.random();
  let useToken;
  if (ep.auth === 'none') useToken = false;
  else if (tr < 0.6) useToken = true;
  else if (tr < 0.8) useToken = false;
  else useToken = 'invalid';

  if (useToken === true) headers.Authorization = `Bearer ${token}`;
  else if (useToken === 'invalid') headers.Authorization = `Bearer ${randStr(40)}`;

  // 随机 query 污染
  let path = ep.path;
  if (Math.random() < 0.4) {
    const qs = new URLSearchParams();
    for (let i = 0; i < randomInt(1, 5); i++) qs.set(randStr(randomInt(1, 10)), String(randomScalar()));
    path += (path.includes('?') ? '&' : '?') + qs.toString();
  }

  const body = ep.method === 'GET' ? undefined : randomBody();
  if (body && typeof body === 'object' && !(body instanceof Array)) {
    headers['Content-Type'] = 'application/json';
  }

  let res, status, text, data;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: ep.method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    status = res.status;
    text = await res.text();
  } catch (e) {
    stats.crash++;
    failures.push({ round: stats.total, ep: `${ep.method} ${ep.path}`, error: `fetch failed: ${e.message}` });
    return;
  }

  try {
    data = JSON.parse(text);
  } catch {
    stats.malformed++;
    failures.push({ round: stats.total, ep: `${ep.method} ${path}`, status, body: text.slice(0, 120) });
    return;
  }

  // 断言：响应结构合法（code 为数字，message 为字符串）
  if (typeof data.code !== 'number' || typeof data.message !== 'string') {
    stats.malformed++;
    failures.push({ round: stats.total, ep: `${ep.method} ${path}`, status, body: text.slice(0, 120), reason: '响应结构非法' });
    return;
  }

  if (status >= 500) {
    stats.serverErr++;
    failures.push({ round: stats.total, ep: `${ep.method} ${path}`, status, code: data.code, message: data.message });
    return;
  }

  if (status >= 400 || data.code !== 0) {
    stats.businessErr++;
  } else {
    stats.ok++;
  }
}

async function main() {
  // 登录拿 token
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(AUTH),
  });
  const loginData = await login.json();
  const token = loginData.data?.token;
  if (!token) {
    console.error('登录失败，无法运行 monkey 测试');
    process.exit(1);
  }

  // 创建一个 monkey 专用 provider（用无效凭证，避免污染 R2）
  const prov = await fetch(`${BASE}/api/providers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provider_type: 'github',
      name: 'monkey-' + randStr(4),
      credentials: { token: 'ghp_monkey' },
      settings: { owner: 'o', repo: 'r', cdnType: 'jsdelivr' },
    }),
  });
  const provData = await prov.json();
  const providerId = provData.data?.id ?? 1;

  const endpoints = buildEndpoints(providerId);
  console.log(`开始 monkey 测试，共 ${ROUNDS} 轮，端点池 ${endpoints.length} 个\n`);

  for (let i = 0; i < ROUNDS; i++) {
    await runRound(endpoints, token);
    if ((i + 1) % 50 === 0) {
      process.stdout.write(`  已执行 ${i + 1}/${ROUNDS}  ok=${stats.ok} bizErr=${stats.businessErr} srvErr=${stats.serverErr} malformed=${stats.malformed} crash=${stats.crash}\r`);
    }
  }

  // 清理 monkey provider
  await fetch(`${BASE}/api/providers/${providerId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });

  console.log('\n\n========== Monkey 测试结果 ==========');
  console.log(`总轮数     : ${stats.total}`);
  console.log(`成功       : ${stats.ok}`);
  console.log(`业务错误(4xx/code!=0): ${stats.businessErr}`);
  console.log(`服务端 5xx : ${stats.serverErr}  ${stats.serverErr === 0 ? '✅' : '❌'}`);
  console.log(`响应格式错误: ${stats.malformed}  ${stats.malformed === 0 ? '✅' : '❌'}`);
  console.log(`连接崩溃   : ${stats.crash}  ${stats.crash === 0 ? '✅' : '❌'}`);
  console.log('====================================');

  if (failures.length) {
    console.log('\n失败样例（最多 10 条）:');
    failures.slice(0, 10).forEach((f) => console.log(`  [round ${f.round}] ${f.ep} -> ${f.status ?? ''} ${f.reason ?? f.error ?? ''} ${f.message ?? ''}`.trim()));
  }

  process.exit(stats.serverErr + stats.malformed + stats.crash > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('monkey 主流程异常', e);
  process.exit(1);
});
