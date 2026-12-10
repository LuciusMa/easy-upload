#!/usr/bin/env node
/**
 * 准备 Tauri sidecar：node 二进制 + 后端 bundle + 生产依赖。
 * 只依赖 Node 内置模块，macOS / Windows / Linux 均可直接运行，不依赖 bash。
 * 生产依赖安装在临时目录后搬运，不会破坏 backend/node_modules。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const BACKEND = path.join(ROOT, 'backend');
const TAURI = path.join(ROOT, 'desktop', 'src-tauri');
const BINARIES = path.join(TAURI, 'binaries');
const RESOURCES = path.join(TAURI, 'resources', 'backend');
const STAGING = path.join(TAURI, '.sidecar-tmp');

/** sharp 的可选原生包全部外置，避免 esbuild 尝试解析平台不匹配的二进制 */
const SHARP_TARGETS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linuxmusl-x64',
  'win32-x64',
];

function npm(cwd, args) {
  // 通过当前 npm 的 CLI 入口执行，避免 Windows 下找不到 npm 命令
  const npmCli = process.env.npm_execpath;
  if (npmCli) {
    execFileSync(process.execPath, [npmCli, ...args], { cwd, stdio: 'inherit' });
  } else {
    execFileSync('npm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  }
}

function sizeBytes(target) {
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) return stat.size;
  return fs
    .readdirSync(target, { withFileTypes: true })
    .reduce((sum, entry) => sum + sizeBytes(path.join(target, entry.name)), 0);
}

function mb(target) {
  return (sizeBytes(target) / 1024 / 1024).toFixed(1);
}

/** 剔除只在开发/文档场景使用的文件，减小安装包体积 */
function prune(root) {
  const dropDirs = new Set([
    'test',
    'tests',
    '__tests__',
    'docs',
    'example',
    'examples',
    'benchmark',
    'bench',
    '.github',
    '.gitlab',
    'scripts',
  ]);
  const dropFiles = /\.(md|markdown|txt|map|ts|o)$/;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (dropDirs.has(entry.name)) fs.rmSync(target, { recursive: true, force: true });
      else prune(target);
    } else if (dropFiles.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      fs.rmSync(target, { force: true });
    }
  }
}

// 1) 目标 triple：CI 通过 TARGET_TRIPLE 指定，本地默认取 rustc host
const host = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host:\s*(\S+)$/m)?.[1];
const TRIPLE = process.env.TARGET_TRIPLE || host;
if (!TRIPLE) {
  throw new Error('无法确定 target triple，请安装 rustc 或设置 TARGET_TRIPLE');
}
const suffix = TRIPLE.includes('windows') ? '.exe' : '';
const nodeBinName = `backend-${TRIPLE}${suffix}`;
console.log(`目标平台: ${TRIPLE}`);

// 2) 确认后端开发依赖（esbuild 打包需要能解析全部 import）
if (!fs.existsSync(path.join(BACKEND, 'node_modules', 'esbuild', 'package.json'))) {
  console.log('==> 安装后端依赖（含 esbuild）');
  npm(BACKEND, ['install', '--no-audit', '--no-fund']);
}

// 3) 用 esbuild 打包后端为 CJS bundle，原生模块保持 external
console.log('==> 打包后端 bundle.cjs');
fs.mkdirSync(RESOURCES, { recursive: true });
const backendRequire = createRequire(path.join(BACKEND, 'package.json'));
const esbuild = backendRequire('esbuild');
esbuild.buildSync({
  entryPoints: [path.join(BACKEND, 'src/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(RESOURCES, 'bundle.cjs'),
  absWorkingDir: BACKEND,
  logLevel: 'info',
  external: [
    'sharp',
    'better-sqlite3',
    ...SHARP_TARGETS.flatMap((target) => [
      `@img/sharp-${target}`,
      `@img/sharp-libvips-${target}`,
    ]),
  ],
});

// 4) 复制当前 Node 作为 sidecar，保证与安装原生模块时的 ABI 一致
console.log('==> 准备 node sidecar 二进制');
fs.mkdirSync(BINARIES, { recursive: true });
const outBin = path.join(BINARIES, nodeBinName);
fs.copyFileSync(process.execPath, outBin);
if (process.platform !== 'win32') fs.chmodSync(outBin, 0o755);

// 5) 在临时目录安装生产依赖，避免破坏 backend/node_modules
console.log('==> 安装生产依赖（--omit=dev）');
fs.rmSync(STAGING, { recursive: true, force: true });
fs.mkdirSync(STAGING, { recursive: true });
try {
  for (const file of ['package.json', 'package-lock.json']) {
    fs.copyFileSync(path.join(BACKEND, file), path.join(STAGING, file));
  }
  npm(STAGING, ['ci', '--omit=dev', '--no-audit', '--no-fund', '--ignore-scripts=false']);
  fs.rmSync(path.join(RESOURCES, 'node_modules'), { recursive: true, force: true });
  fs.renameSync(path.join(STAGING, 'node_modules'), path.join(RESOURCES, 'node_modules'));
} finally {
  fs.rmSync(STAGING, { recursive: true, force: true });
}

// 6) 清理非运行时文件
console.log('==> 清理非运行时文件');
const nodeModules = path.join(RESOURCES, 'node_modules');
// linuxdeploy 会解析 AppDir 内所有 ELF 的依赖，musl 变体在 glibc 环境下
// 找不到 libc.musl-x86_64.so.1 会导致 AppImage 打包直接失败，且运行时不需要
const imgDir = path.join(nodeModules, '@img');
if (fs.existsSync(imgDir)) {
  for (const name of fs.readdirSync(imgDir)) {
    if (name.includes('linuxmusl')) {
      fs.rmSync(path.join(imgDir, name), { recursive: true, force: true });
    }
  }
}
// better-sqlite3 13 起把各平台预编译文件都放在包内，同样会让 linuxdeploy
// 解析到 musl 产物而失败，这里只保留目标平台那一份
const sqlitePrebuilds = path.join(nodeModules, 'better-sqlite3', 'prebuilds');
if (fs.existsSync(sqlitePrebuilds)) {
  const osName = TRIPLE.includes('darwin')
    ? 'darwin'
    : TRIPLE.includes('windows')
      ? 'win32'
      : TRIPLE.includes('musl')
        ? 'linuxmusl'
        : 'linux';
  const archName = TRIPLE.startsWith('aarch64') ? 'arm64' : 'x64';
  const keepPrebuild = `${osName}-${archName}.node`;
  for (const name of fs.readdirSync(sqlitePrebuilds)) {
    if (name !== keepPrebuild) {
      fs.rmSync(path.join(sqlitePrebuilds, name), { force: true });
    }
  }
}
prune(nodeModules);

console.log('');
console.log('✅ sidecar 准备完成');
console.log(`  bundle: ${RESOURCES}/bundle.cjs (${mb(path.join(RESOURCES, 'bundle.cjs'))} MB)`);
console.log(`  node:   ${outBin} (${mb(outBin)} MB)`);
console.log(`  deps:   ${RESOURCES}/node_modules (${mb(path.join(RESOURCES, 'node_modules'))} MB)`);
