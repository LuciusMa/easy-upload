# AGENTS.md

给 AI 编码助手（以及其他自动化工具）的项目上下文。人类向的完整说明见 [README.md](README.md)，需求基线见 [docs/09-需求规格说明书.md](docs/09-需求规格说明书.md)，文档地图见 [docs/README.md](docs/README.md)。

## 项目一句话

多图床（GitHub / Cloudflare R2）统一上传管理工具。形态有两种：Tauri 桌面客户端（内嵌 Node sidecar）与 Docker Web 部署（JWT 认证）。前端 Vue 3 + Vite，后端 Node.js 22 + Fastify 5 + TypeScript，SQLite。

## 常用命令

所有命令都在对应子目录执行，不要在仓库根目录跑 npm。

```bash
# 后端：单测（提交前必须全绿）
cd backend && npm test
cd backend && npm run lint
cd backend && npm run build
cd backend && npm run test:coverage   # 行/分支/函数覆盖率
cd backend && npm run test:mutation   # 变异测试，输出 reports/mutation/summary.json

# 前端：单测 / 类型检查 / E2E
cd frontend && npm test
cd frontend && npm run typecheck
cd frontend && npm run test:e2e    # Playwright，后端与 WS 均 mock，不依赖真实图床
cd frontend && npm run test:coverage
cd frontend && npm run test:mutation

# 桌面端：Rust 单测
cd desktop && npm test
```

- 不要用 `npm test` 的测试数量判断成功与否，以退出码和 vitest 汇总为准（README 中的数量可能滞后）。
- `npm run test:e2e` 需要 Playwright 浏览器已安装（`npx playwright install`）。
- 桌面端开发必须双终端：`npm run dev:frontend` + `npm run dev:desktop`，不要试图用单命令同时拉起。

## 目录边界

| 路径 | 职责 | 改动注意 |
|------|------|----------|
| `backend/src/domain/` | 抽象：`IImageProvider` / `IRepository` / `IImageProcessor` | 业务层只能依赖这里，禁止直接 import infrastructure |
| `backend/src/infrastructure/` | SQLite 仓储、GitHub / R2 Provider、sharp 处理 | 具体实现只由工厂创建 |
| `backend/src/services/` | 业务逻辑 | 不得拼接 SQL，不得直接读 `process.env` 以外的配置源 |
| `backend/src/routes/` | REST + WebSocket | 只做参数校验与编排，不写业务 |
| `backend/src/shared/` | 错误、日志、统一响应、通用工具 | 通用逻辑（扩展名解析、时间格式化）必须放这里复用 |
| `frontend/src/api/` | axios 封装与类型 | 类型与后端响应保持一致 |
| `frontend/src/stores/` | Pinia | 不直接调 axios，走 `api/` |
| `desktop/src-tauri/` | Rust sidecar 启动与窗口控制 | 不要提交 `target/` 下的构建产物 |
| `docs/` | 设计文档 | 改需求/接口/架构时同步更新对应文档 |

## 硬性约束（不要违反）

1. 数据库只支持 SQLite。持久化必须通过 `IRepository` + `createRepository` 工厂；不要新增 MySQL DDL、`mysql2` 依赖、`DB_TYPE=mysql` 配置或 MySQL compose profile，除非用户明确要求。
2. 删除是永久的：远端原图 + 变体 + 预览 + 本地记录一起删。不存在软删除、回收站、`deleted`/`deleted_at` 列，schema v7 已移除。
3. 所有图片操作（上传、图库、文件夹、同步、修复）只作用于当前选中的图床，不跨图床聚合。
4. 上传与同步必须幂等，并支持部分失败恢复。
5. 敏感配置（GitHub token、R2 key/secret、登录密码）必须 AES-256 加密后再落库。
6. 编辑图床配置时，后端不得回显已有凭证；用户未主动更换时保留原值，禁止用空值覆盖。
7. 新增图床配置必须先测连通、通过后才落库；失败要删除临时记录。
8. 布尔型 query 参数用 `z.enum(['true','false']).transform(v => v === 'true')`，禁止 `z.coerce.boolean()`（`'false'` 会被解析成 true）。
9. 格式变体：上传时用 sharp 本地转码，生成与原始文件同目录、同名的 `.webp` / `.avif`；原图已是 webp 跳过 webp，原图是 avif/gif 跳过 avif。单个变体失败不能中断整个上传。
10. 前端展示图片用 `<picture>`：avif → webp → 原格式。
11. 文件夹删除必须异步执行、实时推送进度，并要求用户手动输入确认文案。
12. Tauri 窗口初始 `visible: false`，等 sidecar 就绪后再 show；否则路由守卫会因接口未就绪白屏。
13. `frontend/vite.config.ts` 的 `base` 必须是 `'./'`，兼容 `tauri://` 协议。
14. 服务端部署必须保留访问认证，不允许为了调试默认关闭。

## 编码约定

- TypeScript strict，Node 22+，ESM。后端测试用 vitest，前端组件测试用 vitest + @vue/test-utils（jsdom）。
- 核心逻辑改动先写测试（TDD）；Service、Provider、通用工具必须有单测。
- 通用工具优先复用现有实现（`backend/src/shared/`），不要重复造轮子。
- 不写 `any` 兜底；错误统一走 `shared/` 的错误类型与 errorHandler。
- 注释只解释“为什么”，不解释“做了什么”。代码与注释统一用中文。

## Git 规范

- 当前开发分支：`ai`。不要直接提交到 `main`。
- 每次提交前必须 `cd backend && npm test` 全绿；涉及前端/桌面端改动还要跑对应测试。
- 一个提交只做一件事，便于独立回滚；提交信息简洁描述变更（如 `fix: 修复 R2 自定义域名拼接`）。
- 除非用户明确要求，不要 commit、push 或改写历史。

## 已知易踩的坑

- Tauri 打包前清除 `desktop/src-tauri/target/release/bundle` 与 `target/release/resources`，否则会打进去旧的前端资源，出现白屏。
- 后端 CORS 用函数式 origin + `credentials: false`，不要改回静态 origin + `credentials: true`。
- `UploadService.runBatch` 在去重命中/冲突跳过时不要补发通用的 `done` 事件，否则会覆盖去重链接字段。
- 远端 key 拼 URL 时必须做路径编码，否则含空格的文件预览 400。
- 集成测试 `backend/tests/integration/api.test.mjs` 需要先启动后端并配置真实 R2 凭证，默认不随 `npm test` 运行。
- `better-sqlite3` 必须保持 13+（N-API 实现）：11/12 在 Node 24 下 GC 回收 prepared statement 时会命中 `RemoveEnvironmentCleanupHook` 断言，直接 SIGABRT 掉整个后端进程（表现为界面 Network Error、同步日志停在「进行中」）。
