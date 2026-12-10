# EasyUpload MVP 开发计划

> 状态：现行  
> 版本：v1.3  
> 日期：2026-12-10（初版 2026-10-20）  
> 范围：原 4 大功能 + 产品评审 6 项 P0  
> 说明：本版将 MySQL 方案标记为搁置，仅保留 SQLite 与 IRepository 抽象。

---

## 1. MVP 范围确认

| 功能 | 说明 |
|------|------|
| F1 上传 | 拖拽 / 选择文件 / 文件夹递归 / **剪贴板粘贴** |
| F2 压缩 | sharp 自动生成 WebP 预览图（早停、EXIF 修正、PNG 保透明） |
| F3 管理 | 图片列表、文件夹树、原图/预览链接复制、删除（软删） |
| F4 同步 | 手动同步远程 → 本地索引，文件夹式展示 |
| F5 命名与冲突 | sanitize + namingStrategy + conflictStrategy（rename/skip/overwrite） |
| F6 哈希去重 | SHA-256 命中直接复用链接（"秒传"） |
| F7 认证 | 服务器部署强制登录（初始化向导设密码）；桌面端免认证 |
| F8 新手引导 | 三步向导：设密码 → 配图床 → 测试连接 |
| F9 jsDelivr | GitHub Provider 支持 cdnType=raw/jsdelivr/custom |

**不在 MVP**：批量复制、用量面板 UI、多用户、图床迁移、托盘；删除残留 UI 已实现（v0.1.0 追加）。

---

## 2. 阶段划分与任务分解

### Phase 0：项目脚手架（第 1 步）

- [x] 目录初始化：`backend/` `frontend/`（pnpm workspace 非必需，先独立 package.json）
- [x] backend：`typescript` `fastify` `@fastify/cors` `@fastify/multipart` `@fastify/websocket` `@fastify/rate-limit` `zod` `sharp` `better-sqlite3` `@octokit/rest` `@aws-sdk/client-s3` `@aws-sdk/lib-storage` `winston` `bcryptjs` `jsonwebtoken` `p-limit` `dotenv`；dev：`vitest` `tsx` `eslint` `@types/*`
- [x] tsconfig（严格模式，paths `@/*`）、ESLint、`.env.example`（按架构文档 §5.3 + `AUTH_ENABLED` `JWT_SECRET`）
- [x] 前端：Vite + Vue3 + TS + Pinia + vue-router + naive-ui + axios

**验收**：`npm run dev` 后端起 3000 端口 `/health` 返回 ok；前端起 5173。

### Phase 1：后端核心（第 2-4 步）

**Step 1 基础层**
- [x] `config/`（Zod 校验 env，缺 APP_ENCRYPTION_KEY 拒绝启动）
- [x] `shared/logger.ts`（winston + 脱敏）、`shared/errors.ts`（AppError 体系）
- [x] `infrastructure/crypto/encryption.ts`（AES-256-CBC，iv:cipher 格式）
- [x] 数据库层：`connection.ts`（SQLite WAL + foreign_keys）、`schema.ts`（**含 v2：users 表 + images.content_hash**）、MigrationRunner（v1 建表、v2/v3 增量）

**Step 2 领域与基础设施**
- [x] `domain/` 全部接口与实体类型（IImageProvider / IRepository / IImageProcessor）
- [x] `SqliteRepository` 全量实现；`MysqlRepository` 复用同 SQL 结构适配占位符（`?` 两者通用，注意 SQLite 无 `ON UPDATE` → 应用层写 updated_at）
- [x] `SharpProcessor`（metadata / generatePreview 早停 / convert）
- [x] `BaseProvider`（buildRemoteKey、解密延迟化）→ `GitHubProvider`（含 cdnType URL 生成、overwrite 先取 sha）→ `CloudflareR2Provider`（>5MB multipart）
- [x] `ProviderFactory` 注册两种类型

**Step 3 业务服务**
- [x] `AuthService`：init / login（bcrypt 校验、JWT 签发 7d）/ me / 改密
- [x] `UploadService`：Worker Pool（p-limit=3）+ **去重流水线**（SHA-256 → 命中秒传 → sanitize → namingStrategy → conflictStrategy）+ 进度推送（ProgressTracker WebSocket）
- [x] `SyncService`：listObjects 分页 → Map 对比 → 新增/更新/软删 → rebuildFolderTree → sync_logs 收尾
- [x] `ImageService`、`FolderService`、`ProviderService`（CRUD + test 连接）、`StatsService`（用量聚合 SQL）

**Step 4 API 装配**
- [x] Fastify app：错误处理插件、auth 钩子（白名单 `/api/auth/*` `/health`；`AUTH_ENABLED=false` 或桌面模式跳过）
- [x] 路由：auth / providers / uploads（multipart）/ images（硬删 + 删除残留）/ folders / sync / stats
- [x] 全部 body 用 Zod schema 校验；统一响应包 `{ code, data, message }`
- [x] WebSocket `/ws/progress?taskId=&token=`

**验收**：vitest 单测覆盖 crypto / processor / naming-conflict / dedup；Postman 走完 auth → 配 GitHub → 上传 → 列表 → 同步 全链路。

### Phase 2：前端（第 5-6 步）

**Step 5 骨架与向导**
- [x] axios 封装（401 → 登录页）、auth store、路由守卫（initialized? → logged in? → has provider?）
- [x] OnboardingWizard 三步、登录页
- [x] 布局：侧边栏（上传 / 图库 / 同步 / 残留清理 / 设置）

**Step 6 核心页面**
- [x] HomeView：DropZone（拖拽 + 点击 + 文件夹 webkitdirectory 递归）+ **全局 paste 监听** + 上传面板（逐文件进度条、状态、失败重试按钮、秒传标记）
- [x] GalleryView：FolderTree + ImageGrid（懒加载、预览大图、复制链接弹窗：原图/预览/Markdown/HTML）+ 筛选（provider / folder / search）
- [x] SyncView：手动同步按钮 + 日志列表
- [x] SettingsView：Provider CRUD + 测试连接 + cdnType/命名策略配置 + 压缩参数 + 修改密码
- [x] WebSocket composable（断线重连 3 次指数退避）

**验收**：浏览器走通 粘贴截图 → 秒传提示 → 图库复制 Markdown → 同步 全流程。

### Phase 3：桌面端与交付（第 7 步）

- [x] Tauri 初始化（`desktop/`），Node 后端打为 sidecar，窗口指向前端 dist
- [x] 应用退出 kill sidecar；数据目录用 `appDataDir`
- [x] docker-compose（backend + frontend nginx）与 README 部署说明更新

**实际交付补充**：
- [x] 窗口默认隐藏，后端 `/health` 通过后再显示
- [x] sidecar 打包只保留生产依赖并清理非运行时文件
- [x] macOS ad-hoc 签名与去 quarantine 脚本
- [x] 删除残留清理 UI（原计划外）
- [ ] Windows / Linux 实际构建与验证
- [x] MySQL 方案搁置：仅保留 `IRepository` 抽象与 SQLite 实现，不实现 MySQL

---

## 3. 关键实现备忘（防踩坑）

| 项 | 要点 |
|----|------|
| GitHub 上传 | 文件已存在必须先 GET 取 sha 再 PUT；批量用 200ms 间隔节流 |
| jsDelivr URL | `https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{path}`；默认 cdnType |
| SQLite 时间 | 存 ISO 字符串；`updated_at` 应用层写；启动 `PRAGMA foreign_keys=ON` + WAL |
| 去重哈希 | 对**原图 Buffer** 算 SHA-256 取前 16 hex，与压缩并行 |
| 秒传 | 命中 content_hash 时跳过压缩+上传，直接复制已有记录 URL 返回 |
| 认证开关 | `AUTH_ENABLED`：服务器默认 true；桌面 sidecar 注入 false |
| Web 粘贴 | `document` 级 paste 监听，target 为 input/textarea 时跳过 |
| 文件夹上传 | `input webkitdirectory` + 拖拽走 `webkitGetAsEntry` 递归；排除 `.` 开头与 node_modules |
| 临时文件 | multipart 落盘 temp 目录，文件处理完即删；定期清理 1h 前残留 |

---

## 4. 里程碑

| 里程碑 | 内容 | 验收 | 状态 |
|--------|------|------|------|
| M1 | Phase 0+1 完成 | 后端 API 全链路 Postman 通过 | ✅ 已完成 |
| M2 | Phase 2 完成 | Web 端完整可用（localhost 部署） | ✅ 已完成 |
| M3 | Phase 3 完成 | 三平台桌面包 + docker-compose 一键部署 | 🟡 macOS x64（Intel）与 Windows 已完成实机验证；macOS arm64 / Linux 未实机验证 |

---

## 变更记录

| 版本 | 日期 | 变更 |
|------|------|------|
| v1.3 | 2026-12-10 | M3 状态更新：macOS x64（Intel）与 Windows 已实机验证，arm64 / Linux 未实机验证 |
| v1.2 | 2026-12-08 | MySQL 方案标记为搁置；移除 mysql2 与 MySQL 部署任务 |
| v1.1 | 2026-12-07 | 更新 Phase 3 状态；补充回收站 UI、窗口显示、sidecar 瘦身等实际交付；里程碑状态化 |
| v1.0 | 2026-10-20 | 初版 |
