# EasyUpload 图床管理工具

> 多图床统一管理工具。支持 GitHub、Cloudflare R2，一键上传自动压缩，远程同步 + 本地索引。  
> 提供 **Tauri 桌面客户端**（跨平台，免登录）和 **Docker Web 部署**（分账号，未做权限控制，可按需二开）两种形态。  
>
> 这个项目是我和 AI 协作从零做出来的，完整的踩坑过程与反思见 [开发历程](docs/19-开发历程（AI协作）.md)。如果它对你有用，欢迎点个 ⭐️。

---

## ✨ 功能特性

| 功能 | 说明 |
|------|------|
| 多图床支持 | GitHub + Cloudflare R2，Repository 抽象层可扩展 |
| 拖拽上传 | 文件 / 文件夹拖拽上传，自动保留远程目录结构 |
| 秒传去重 | SHA-256 哈希检测已上传文件，直接复用链接 |
| 冲突策略 | 重命名 / 跳过 / 覆盖 三种命名冲突处理 |
| 自动压缩 | sharp 生成 WebP 预览图，默认最长边 1280px、质量 80 |
| 格式变体 | 原图/预览自动生成 WebP + AVIF 变体，原图已是对应格式时跳过 |
| 链接格式 | 原图 / 预览 / WebP / AVIF / Markdown / HTML 一键复制 |
| 远程同步 | 将远程图床文件同步到本地索引，文件夹式浏览 |
| 删除 | 图床文件物理删除（原图 + 变体 + 预览），失败文件进入残留列表可重试 |
| 实时进度 | WebSocket 推送上传进度，HTTP 轮询兜底 |
| 派生文件修复 | 为历史图片补齐预览图与原图 WebP/AVIF 变体（`POST /api/images/repair-tasks`，后台任务 + 进度卡） |
| 免密桌面端 | 桌面模式跳过登录，凭证本地加密存储 |
| Web 服务端 | Docker 部署，SQLite 持久化，JWT 认证 |

---

## 🏗️ 技术栈

```
┌─────────────────────────────────────────────┐
│ Client Layer                                 │
│  Web UI:  Vue 3 + Vite + Pinia + Naive UI    │
│  Desktop: Tauri 2 (Rust) + Node sidecar      │
├─────────────────────────────────────────────┤
│ Backend Service                              │
│  Runtime:    Node.js 22+ (LTS)               │
│  Framework:  Fastify 5 (插件化 + WebSocket)   │
│  Language:   TypeScript 5.7 (strict)         │
│  Image:      sharp (libvips)                 │
│  DB:         SQLite (better-sqlite3)；IRepository 预留多数据库扩展 │
│  Validation: Zod                             │
├─────────────────────────────────────────────┤
│ Storage Providers                            │
│  GitHub:    @octokit/rest                    │
│  R2/S3:     @aws-sdk/client-s3               │
└─────────────────────────────────────────────┘
```

---

## 📂 目录结构

```
EasyUpload/
├── backend/                      # 后端服务（Fastify + TS）
│   ├── src/
│   │   ├── config/               # 环境配置、默认值
│   │   ├── domain/               # 核心抽象：IImageProvider / IRepository / IImageProcessor
│   │   ├── infrastructure/       # 实现：数据库、Provider、sharp 处理
│   │   ├── plugins/              # Fastify 插件：auth / errorHandler
│   │   ├── routes/               # REST 路由 + WebSocket
│   │   ├── services/             # 业务逻辑：Upload / Sync / Image / Provider ...
│   │   ├── shared/               # 错误、日志、统一响应
│   │   ├── app.ts                # Fastify 实例
│   │   └── main.ts               # 入口（启动 sidecar 或独立进程）
│   ├── tests/                    # vitest 单测 + 集成测试脚本
│   ├── .env.example
│   ├── Dockerfile
│   └── package.json
│
├── frontend/                     # Web 前端（Vue 3 + Vite）
│   ├── src/
│   │   ├── api/                  # axios 封装 + 类型定义
│   │   ├── components/           # 通用组件：DropZone / ImageGrid / ProviderForm ...
│   │   ├── composables/          # useUploader / useUploadProgress
│   │   ├── layouts/              # MainLayout
│   │   ├── router/               # vue-router + Network Error 重试 guard
│   │   ├── stores/               # Pinia stores：auth / provider
│   │   ├── views/                # 页面：Onboarding / 图库 / 同步 / 设置 / 登录
│   │   ├── App.vue + main.ts + config.ts
│   │   └── style.css
│   ├── Dockerfile + nginx.conf   # SPA 部署 + API/WS 反代
│   ├── vite.config.ts            # base: './'（兼容 tauri:// 协议）
│   └── package.json
│
├── desktop/                      # Tauri 桌面端
│   ├── src-tauri/                # Rust 工程
│   │   ├── src/main.rs           # sidecar 启动 + 后端 ready 后 show WebView
│   │   ├── tauri.conf.json      # 端口 18080、identifier com.easyupload.app
│   │   ├── binaries/             # sidecar 二进制（node 副本，平台名动态生成）
│   │   └── resources/backend/    # bundle.cjs + 生产依赖 node_modules
│   ├── scripts/
│   │   ├── prepare-sidecar.mjs   # esbuild 打包 + 生产依赖瘦身（跨平台）
│   │   └── sign-app.sh           # codesign + 去除 quarantine
│   └── package.json
│
├── scripts/                      # 跨子项目共享脚本（变异审计 mutation-audit.mjs 等）
├── docker-compose.yml            # backend + frontend
├── .env.example                  # Docker 环境变量模板
├── docs/                         # 设计文档（见文末索引）
└── README.md
```

---

## 🚀 快速开始

### 一、纯后端开发（独立运行，Web 模式）

```bash
cd backend
cp .env.example .env
# 编辑 .env，至少设置 APP_ENCRYPTION_KEY
# 生成密钥：openssl rand -hex 32

npm install
npm run dev            # tsx watch，热重载 http://127.0.0.1:3000
npm test               # 264 个单元测试
npm run build          # tsc → dist/
npm run start          # node dist/main.js
```

环境变量一览（完整见 [backend/.env.example](backend/.env.example)）：

| 变量 | 默认 | 说明 |
|------|------|------|
| `NODE_ENV` | `development` | `development` / `production` |
| `DEPLOY_MODE` | `server` | `server`（强制认证）/ `desktop`（sidecar 注入，免认证）|
| `PORT` | `3000` | 监听端口 |
| `APP_ENCRYPTION_KEY` | **必填** | 64 位 hex，加密存储 Provider 凭证 |
| `JWT_SECRET` | **必填** | 至少 8 位；生产环境要求 ≥ 32 位随机字符串，默认占位值会拒绝启动 |
| `DB_PATH` | `./data/easyupload.db` | SQLite 文件路径（当前仅支持 SQLite） |
| `CORS_ORIGINS` | `http://localhost:5173` | 允许的来源（逗号分隔）；生产环境为空时不返回跨域头 |
| `MAX_FILE_SIZE_MB` | `50` | 单文件大小上限 |
| `UPLOAD_CONCURRENCY` | `3` | 上传并发（GitHub 单独由 `GITHUB_UPLOAD_CONCURRENCY` 控制，默认 2） |
| `PREVIEW_AVIF_QUALITY` | `55` | AVIF 变体质量 |
| `TASK_RETENTION_MINUTES` | `30` | 后台任务结果保留时长 |
| `RATE_LIMIT_MAX` | `300` | 单窗口最大请求数 |

### 二、前端开发

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173（dev server，自动代理 /api 到后端 3000）
npm run typecheck      # vue-tsc 类型检查
npm run build          # 输出到 dist/
```

### 三、桌面端开发（两步式）

桌面端 sidecar 架构决定了开发模式需要分两个终端：

```bash
# 终端 1 — 前端 dev server
cd desktop
npm run dev:frontend   # 等同于 cd ../frontend && npm run dev
# → 监听 http://localhost:5173

# 终端 2 — Tauri dev + sidecar 准备
cd desktop
npm run dev:desktop    # 先 sidecar（esbuild 打包 + 生产依赖）→ tauri dev
# → Rust 编译 → 启动 sidecar（后端监听 127.0.0.1:18080）→ 打开 WebView
```

**sidecar 准备脚本做了什么**（[prepare-sidecar.mjs](desktop/scripts/prepare-sidecar.mjs)）：

1. 确认 backend 依赖完整（`esbuild` 已在 devDependencies）
2. `esbuild src/main.ts` → `bundle.cjs`（`sharp` / `better-sqlite3` 等原生模块 external）
3. 复制当前运行的 `node` 为平台对应的 sidecar 二进制（`backend-aarch64-apple-darwin` 等）
4. 在 `src-tauri/.sidecar-tmp` 用 `npm ci --omit=dev` 安装生产依赖 → 移到 `resources/backend/node_modules/`（不破坏 backend 开发依赖）
5. 清理 md / ts / test / docs 等非运行时文件（`.app` 约 235MB → `.dmg` 约 65MB）

### 四、桌面端打包发布

```bash
cd desktop
npm run build:mac      # sidecar → tauri build → codesign + xattr -d quarantine（仅 macOS）
npm run build:app      # 仅 sidecar → tauri build（Windows / Linux 用）
```

产物位置：`desktop/src-tauri/target/release/bundle/`
- `.app` — macOS 应用（约 235MB）
- `.dmg` — 安装包（约 65MB）

跨平台出包由 GitHub Actions 完成（`.github/workflows/build.yml`）：push/PR 执行 `secret-scan` + `test` 门禁；`workflow_dispatch` 或 `v*` tag 产出四平台产物（macOS arm64/x64 zip、Windows NSIS `.exe`、Linux `.AppImage`），在对应 run 的 Artifacts 下载。

### 五、Docker 部署（Web 模式）

```bash
# 1. 准备环境变量
cp .env.example .env
# 编辑 .env，设置 APP_ENCRYPTION_KEY（必填）、JWT_SECRET、CORS_ORIGINS

# 2. 启动（SQLite）
docker compose up -d --build

# 3. 查看日志
docker compose logs -f backend
docker compose logs -f frontend
```

服务访问地址：
- 前端 → http://localhost:8080
- 后端 API → http://localhost:3000

**注意**：首次启动需访问前端，完成 Onboarding（设置管理员密码 → 创建首个 Provider 配置 → 测试连接）。

### 六、后端 API 快速测试

```bash
# health check
curl http://127.0.0.1:3000/health

# 创建 Provider 配置（Server 模式需先登录获取 token）
curl -X POST http://127.0.0.1:3000/api/providers \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "provider_type": "cloudflare_r2",
    "name": "我的 R2",
    "credentials": {
      "accessKeyId": "...",
      "secretAccessKey": "...",
      "accountId": "..."
    },
    "settings": {
      "bucket": "my-bucket",
      "customDomain": "https://img.example.com"
    }
  }'

# 上传图片（multipart/form-data）
# manifest 与文件到达顺序一一对应，用于保留文件夹相对路径
curl -X POST http://127.0.0.1:3000/api/uploads \
  -H "Authorization: Bearer $TOKEN" \
  -F 'providerConfigId=1' \
  -F 'manifest=[{"relativePath":"image1.png"},{"relativePath":"image2.jpg"}]' \
  -F "files=@image1.png" \
  -F "files=@image2.jpg"
```

完整 API 规格见 [docs/06-API设计文档.md](docs/06-API设计文档.md)。

---

## 🔑 关键架构决策

| 决策 | 选择 | 理由 |
|------|------|------|
| 后端语言 | Node.js + TypeScript | 与前端统一技术栈，Tauri 可 sidecar 嵌入 |
| 桌面端 | Tauri 2 | Rust 原生 + WebView，安装包 66MB，远小于 Electron |
| 数据库 | Repository 抽象层 | 业务层只依赖 `IRepository`；当前 SQLite，未来可扩展其他数据库 |
| 图片处理 | sharp（libvips） | 比 ImageMagick 快 4-5x |
| 预览图 | WebP，maxEdge=1280，quality=80 | 同画质比 JPEG 小 25-35%，原图 < 300KB 跳过 |
| CORS | 函数式 `origin: (origin, cb) => cb(null, true)` + `credentials:false` | 避免 `credentials:true + origin:true` 下 @fastify/cors reflect 丢失 `Access-Control-Allow-Origin` 的 bug |
| Vite base | `'./'` | 兼容 Tauri `tauri://` 自定义协议，不能用绝对路径 `'/'` |
| 隐藏 file input | `position:absolute; left:-9999px; opacity:0` | `display:none` 在 macOS WebView 中 `.click()` 会静默失败 |

---

## 🧪 测试

```bash
cd backend
npm test                               # 264 个后端单元测试
node tests/integration/api.test.mjs    # 38 个集成用例（需先启动后端并配置 R2 测试凭证）

cd ../frontend
npm test                               # 146 个前端单元测试
npm run test:e2e                       # 19 个浏览器 E2E（Playwright，mock 后端）

cd ../desktop
npm test                               # 4 个桌面端 Rust 单元测试
```

```bash
# 覆盖率（行 / 分支 / 函数）
cd backend && npm run test:coverage
cd frontend && npm run test:coverage
# 变异测试（检验测试真实有效性，筛查虚假糊弄断言）
cd backend && npm run test:mutation
cd frontend && npm run test:mutation
```

测试覆盖：
- 后端单测：naming、去重、加解密、sharp 压缩/变体、上传流水线、同步、补预览、认证、仓储工厂
- 前端单测：URL 替换、运行环境判断、provider/auth store、上传队列与进度、DropZone、复制链接弹窗、删除确认、文件夹树与删除、派生文件修复、图床配置
- 前端 E2E：登录守卫、粘贴上传 + WS 进度、上传队列跨页保持、图库复制 WebP/AVIF 链接、图床配置引导（测试失败回滚 / 派生文件开关 / 编辑凭证安全）、同步页修复入口
- 桌面端单测：加密/JWT 密钥创建与复用、后端端口
- 集成测试：Fastify 路由（上传 / 同步 / Provider CRUD / 认证 / 删除与残留 / 统计）
- 变异测试：后端 / 前端目标模块已引入 Stryker，桌面端目标函数已引入 cargo-mutants
- 未覆盖：桌面端窗口启动与 sidecar 联调（手工）

---

## ⚠️ 已知限制

1. **桌面端体积**：sidecar 嵌入完整 Node.js + sharp 原生模块，`.dmg` ~66MB。Electron 反而因为没有 sharp 原生依赖可能更小，但 Tauri 的优势是内存占用（~50MB vs Electron ~200MB）。
2. **跨平台构建**：本机（macOS）只能构建 macOS；Windows / Linux 由 GitHub Actions 在对应 runner 构建（sidecar 二进制与平台绑定）。CI 已实测出包；macOS x64（Intel）与 Windows x64 已实机安装验证可用，macOS arm64 与 Linux 尚未实机冒烟。
3. **Server 模式首次登录**：Server 模式下首次访问会进入 Onboarding，调用 `POST /api/auth/initialize` 创建管理员；桌面模式自动跳过认证。
4. **R2 自定义域名**：R2 未配置 `customDomain` 时会生成 `https://{bucket}.{accountId}.r2.cloudflarestorage.com/{key}`，Bucket 未开放公共访问时链接无法直接打开。
5. **MySQL 已搁置**：当前只支持 SQLite。持久化层通过 `IRepository` 抽象与 `createRepository` 工厂隔离，未来更换数据库时新增实现即可，不需要改业务层。
6. **历史图片无变体**：早期上传的图片没有 WebP/AVIF 变体，复制弹窗中的变体链接可能 404；可在「同步 → 修复历史图片」中补齐预览图与原图变体。
7. **无密码找回**：当前版本没有自助找回管理员密码的功能，请妥善保管并备份。

---

## 📄 文档索引

完整文档地图、状态与维护规则见 [docs/README.md](docs/README.md)。

| # | 文档 | 状态 | 说明 |
|---|------|------|------|
| 01 | [架构设计文档](docs/01-架构设计文档.md) | 现行 | 技术选型、核心抽象层、安全、部署架构 |
| 02 | [UML 图](docs/02-UML图/) | 现行 | ER 图、上传/同步 流程图 + 时序图（PNG + Mermaid 源码） |
| 03 | [概要设计文档](docs/03-概要设计文档.md) | 现行 | 模块详细设计：Service、Provider、前端组件、Tauri sidecar |
| 04 | [数据库设计文档](docs/04-数据库设计文档.md) | 现行 | ER 图 + SQLite DDL + schema v3（MySQL 已搁置） |
| 05 | [开发规范文档](docs/05-开发规范文档.md) | 现行 | 代码风格、Git 规范、错误处理、测试规范 |
| 06 | [API 设计文档](docs/06-API设计文档.md) | 现行 | REST API 完整规格 + WebSocket 协议 |
| 07 | [产品设计评审与改进](docs/07-产品设计评审与改进.md) | 历史 | 产品评审记录，结论已合并；不作为需求依据 |
| 08 | [MVP 开发计划](docs/08-MVP开发计划.md) | 现行 | Phase 1-3 开发路线图与状态 |
| 09 | [需求规格说明书](docs/09-需求规格说明书.md) | 现行 | **需求基线**：已实现功能 FR/NFR 与验收标准 |
| 10 | [测试方案](docs/10-测试方案.md) | 现行 | 测试策略、用例矩阵、执行结果 |
| 11 | [部署运维手册](docs/11-部署运维手册.md) | 现行 | Docker / 桌面端构建、备份恢复、排障 |
| 12 | [用户使用手册](docs/12-用户使用手册.md) | 现行 | 面向业务用户的操作说明 |
| 13 | [发布说明](docs/13-发布说明.md) | 现行 | 版本内容、已知问题、升级说明 |
| 14 | [需求追踪矩阵](docs/14-需求追踪矩阵.md) | 现行 | 需求 → 设计 → 实现 → 测试 |
| 15 | [当前架构梳理](docs/15-当前架构梳理.md) | 现行 | 架构现状、核心数据流、问题清单（P1-P3） |
| 18 | [跨平台构建与 CI 发布方案](docs/18-跨平台构建与CI发布方案.md) | 已落地 | 保留 Tauri、Node 化构建脚本、GitHub Actions 四平台出包与分发（v0.1.2 已发布） |
| 19 | [开发历程（AI 协作）](docs/19-开发历程（AI协作）.md) | 现行 | 从需求到跨平台出包的个人复盘：AI 编码、治理、测试与重构经验 |

---

## 📄 许可证

源代码与设计文档按 MIT 许可发布。
