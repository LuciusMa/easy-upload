# EasyUpload 图床管理工具 - API 接口设计文档

> 状态：现行  
> 版本：v1.7  
> 日期：2026-12-07（初版 2026-10-20）  
> 基础路径：`/api`  
> 认证：桌面端本地模式无需认证；服务器部署使用 JWT  
> 说明：本版按 v0.1.0 实际路由重写上传、文件夹、删除残留、统计等章节。  
> 字段约定：数据库返回字段统一为 snake_case（如 `provider_type`、`original_url`、`created_at`）；若个别早期示例仍为 camelCase，以代码与本节说明为准。

---

## 1. 通用约定

### 1.1 请求

| 项目 | 说明 |
|------|------|
| 基础 URL | 桌面端：`http://localhost:{port}/api`；服务器：`https://your-domain.com/api` |
| Content-Type | JSON: `application/json`；文件上传: `multipart/form-data` |
| 字符编码 | UTF-8 |
| 时间格式 | ISO 8601 UTC：`2026-10-20T14:30:00Z` |

### 1.2 响应格式

```json
// 成功响应
{
  "code": 0,
  "data": { ... },
  "message": "success"
}

// 错误响应
{
  "code": 40001,
  "error": "ValidationError",
  "message": "参数校验失败",
  "details": [
    { "field": "file", "message": "不支持的文件类型" }
  ]
}

// 列表 + 分页
{
  "code": 0,
  "data": {
    "items": [ ... ],
    "pagination": {
      "page": 1,
      "pageSize": 50,
      "total": 156,
      "totalPages": 4
    }
  }
}
```

### 1.3 错误码

| 码段 | 分类 | 具体码 | 说明 |
|------|------|--------|------|
| 0 | 成功 | 0 | 成功 |
| 1xxx | 通用 | 1001 | 参数校验失败 |
| | | 1004 | 资源不存在 |
| | | 1009 | 冲突 |
| | | 1500 | 内部错误 |
| 2xxx | 认证 | 2001 | 用户名或密码错误 |
| | | 2002 | 登录已过期 |
| | | 2003 | 登录凭证无效 |
| | | 2004 | 未授权 |
| | | 2005 | 系统已初始化 |
| | | 2006 | 系统未初始化 |
| 3xxx | 图床 | 3001 | 图床配置不存在 |
| | | 3002 | 图床配置无效 / 已停用 |
| | | 3003 | 图床上传失败 |
| | | 3004 | 图床删除失败 |
| | | 3005 | 图床列出文件失败 |
| | | 3006 | 图床限流 |
| | | 3007 | 图床连接测试失败 |
| 4xxx | 上传 | 4001 | 文件超过大小限制 |
| | | 4002 | 不支持的文件类型 |
| | | 4003 | 上传任务不存在 |
| | | 4004 | 图片处理失败 |
| 5xxx | 同步 | 5001 | 同步正在进行 |
| | | 5002 | 同步失败 |
| 6xxx | 数据库 | 6001 | 数据库错误 |

---

## 2. 图床配置（Provider）

### 2.1 列出所有图床

```
GET /api/providers
```

**响应**：

```json
{
  "code": 0,
  "data": [
    {
      "id": 1,
      "provider_type": "github",
      "name": "我的GitHub",
      "is_active": true,
      "settings": {
        "owner": "myuser",
        "repo": "my-images",
        "branch": "main",
        "remoteDir": "blog-images",
        "cdnType": "jsdelivr",
        "namingStrategy": "keep",
        "conflictStrategy": "rename",
        "generateDerivatives": true
      },
      "created_at": "2026-12-07 10:30:00",
      "updated_at": "2026-12-07 10:30:00"
    }
  ],
  "message": "ok"
}
```

**注**：敏感字段（token/accessKey）**不会返回**，只返回非敏感 settings。

---

### 2.2 新增图床配置

```
POST /api/providers
Content-Type: application/json
```

**请求体 - GitHub**：

```json
{
  "provider_type": "github",
  "name": "我的博客图床",
  "credentials": {
    "token": "ghp_xxxxxxxxxxxxxxxxxxxx"
  },
  "settings": {
    "owner": "my-github-user",
    "repo": "image-repo",
    "branch": "main",
    "remoteDir": "images/blog",
    "cdnType": "jsdelivr",
    "generateDerivatives": true
  }
}
```

**请求体 - Cloudflare R2**：

```json
{
  "provider_type": "cloudflare_r2",
  "name": "公司图床",
  "credentials": {
    "accessKeyId": "xxxxxxxxxxxxxxxx",
    "secretAccessKey": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "accountId": "xxxxxxxxxxxxxxxxx"
  },
  "settings": {
    "bucket": "my-bucket",
    "customDomain": "img.example.com",
    "remoteDir": "uploads",
    "generateDerivatives": true
  }
}
```

**响应**：

```json
{
  "code": 0,
  "data": {
    "id": 2,
    "provider_type": "cloudflare_r2",
    "name": "公司图床",
    "is_active": true
  }
}
```

**后端处理**：
1. 校验 credentials 和 settings 必填字段
2. 使用 `CryptoService.encrypt()` 加密凭证
3. 存储到 `provider_configs` 表
4. 返回配置（不含明文凭证）

**派生文件开关**：`settings.generateDerivatives` 为可选布尔值，默认 `true`。为 `false` 时该图床只上传原图，不生成预览图与 WebP/AVIF 变体；切换只影响之后上传的图片，不追溯删除或补齐已有派生文件。

---

### 2.3 更新图床配置

```
PUT /api/providers/:id
```

**请求体**（部分字段更新，credentials 可不传即保留原密码）：

```json
{
  "name": "重命名的图床",
  "credentials": {
    "token": "ghp_newtokenxxxxxxxxxxxx"
  },
  "settings": {
    "remoteDir": "images/new-path"
  },
  "is_active": true
}
```

**响应**：同新增。

---

### 2.4 删除图床配置

```
DELETE /api/providers/:id
```

**响应**：

```json
{ "code": 0, "message": "deleted" }
```

**影响**：
- `ON DELETE CASCADE` 会级联删除关联的 images、folders、sync_logs 记录
- 不会删除远程图床的实际文件（只删除本地索引）

---

### 2.5 验证图床配置有效性

```
POST /api/providers/:id/test
```

**响应**：

```json
{
  "code": 0,
  "data": {
    "valid": true,
    "latencyMs": 245,
    "message": "连接成功，仓库可访问"
  }
}
```

```json
{
  "code": 0,
  "data": {
    "valid": false,
    "latencyMs": 0,
    "message": "Authentication failed. Please check your token."
  }
}
```

**后端实现**：调用 `IImageProvider.validateConfig()`。

---

## 3. 图片上传（Upload）

> 实现以 [`backend/src/routes/upload.routes.ts`](../backend/src/routes/upload.routes.ts) 为准。当前只有「创建批次」与「查询批次」两个 HTTP 接口；取消与重试没有独立后端接口。

### 3.1 创建上传批次

```
POST /api/uploads
Content-Type: multipart/form-data
```

**请求字段**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| providerConfigId | string | ✅ | 目标图床 ID |
| manifest | string(JSON) | ✅ | 数组 `[{ "relativePath": "blog/2024/photo.jpg" }]`，顺序必须与文件到达顺序一致 |
| files | File[] | ✅ | 一个或多个图片文件；字段名任意，按到达顺序与 manifest 对应 |

说明：

- 不支持在本次请求里覆盖压缩参数；压缩参数来自服务端环境变量
- 单个文件上限 `MAX_FILE_SIZE_MB`（默认 50MB），单请求文件数上限 `MAX_FILES_PER_REQUEST`（默认 100）
- 不支持的 MIME 会在解析阶段被丢弃；全部被丢弃时返回「没有有效的图片文件」
- 文件夹上传不需要单独接口，只要 manifest 中保留相对路径即可

**示例**（curl）：

```bash
curl -X POST http://localhost:3000/api/uploads \
  -H "Authorization: Bearer $TOKEN" \
  -F "providerConfigId=1" \
  -F 'manifest=[{"relativePath":"blog/2024/photo1.jpg"},{"relativePath":"blog/2024/photo2.png"}]' \
  -F "files=@photo1.jpg" \
  -F "files=@photo2.png"
```

**响应**：

```json
{
  "code": 0,
  "data": {
    "batchId": "550e8400-e29b-41d4-a716-446655440000",
    "totalFiles": 2
  },
  "message": "上传任务已创建"
}
```

**后端处理流程**：

1. 读取 multipart，文件落盘到临时目录
2. 按 manifest 覆盖每个文件的 `relativePath`
3. 校验 `providerConfigId`
4. 创建 `upload_tasks` 与 `upload_task_files` 记录
5. 立即返回 `batchId`，后台异步处理（并发 3）
6. 处理完成后删除临时文件

---

### 3.2 查询上传批次

```
GET /api/uploads/:batchId
```

用于 WebSocket 不可用时的轮询兜底。

**响应**：

```json
{
  "code": 0,
  "data": {
    "task": {
      "id": 1,
      "provider_config_id": 1,
      "batch_id": "550e8400-e29b-41d4-a716-446655440000",
      "status": "completed",
      "total_files": 2,
      "completed_files": 2,
      "failed_files": 0,
      "error_message": null,
      "started_at": "2026-12-07 10:00:00",
      "completed_at": "2026-12-07 10:00:05",
      "created_at": "2026-12-07 10:00:00",
      "updated_at": "2026-12-07 10:00:05"
    },
    "files": [
      {
        "id": 1,
        "task_id": 1,
        "local_path": "/app/data/tmp/....",
        "relative_path": "blog/2024/photo1.jpg",
        "original_name": "photo1.jpg",
        "status": "done",
        "progress": 100,
        "error_message": null,
        "image_id": 101,
        "dedupOriginalUrl": "https://cdn.example.com/photo1.jpg",
        "dedupPreviewUrl": "https://cdn.example.com/_previews/photo1.webp",
        "created_at": "2026-12-07 10:00:00",
        "updated_at": "2026-12-07 10:00:04"
      }
    ]
  },
  "message": "ok"
}
```

`dedupOriginalUrl` / `dedupPreviewUrl` 仅在该文件 `status` 为 `dedup_hit` 时返回，用于前端补齐秒传链接（WebSocket 事件可能早于订阅到达）。

任务不存在时返回：

```json
{ "code": 0, "data": null, "message": "任务不存在" }
```

`status` 取值：`pending` / `running` / `completed` / `cancelled` / `failed`。  
文件 `status` 取值：`pending` / `dedup_hit` / `compressing` / `uploading` / `done` / `failed` / `skipped`。

---

### 3.3 进度推送（WebSocket）

```
WS /ws/progress?taskId=<batchId>&token=<jwt>
```

- 服务端模式必须带 `token`；桌面模式跳过校验
- 订阅成功：`{ "type": "subscribed", "batchId": "...", "code": 0 }`
- 文件进度：包含 `fileId`、`relativePath`、`status`、`progress`、`error`、`dedupHit`、`dedupOriginalUrl`、`dedupPreviewUrl`
- 批次结束：包含 `totalFiles`、`completedFiles`、`failedFiles`
- 心跳：客户端发送 `ping`，服务端返回 `{ "type": "pong" }`

详见第 8 节。

---

### 3.4 取消与重试说明

- **取消**：当前没有 `DELETE /api/uploads/:batchId` 接口；任务一旦创建会继续执行
- **重试**：当前没有后端重试接口；前端把失败项重新加入队列，重新调用 `POST /api/uploads`
- **文件夹上传**：复用 3.1，通过 manifest 的 `relativePath` 保留目录结构，没有单独的 `/api/uploads/folder` 接口

---

## 4. 图片管理（Images）

### 4.1 图片列表

```
GET /api/images
```

**Query 参数**：

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| providerConfigId | int | ✅ | - | 图床 ID |
| folderId | int | ❌ | - | 按文件夹 ID 筛选 |
| folderPath | string | ❌ | - | 按远程路径筛选 |
| search | string | ❌ | - | 按原始文件名模糊搜索 |
| page | int | ❌ | 1 | 页码 |
| pageSize | int | ❌ | 50 | 每页数量（最大 200） |
| trash | ~~`'true' \| 'false'`~~ | - | - | 已移除；不再有回收站 |

**示例**：

```
GET /api/images?providerConfigId=1&page=1&pageSize=50
GET /api/images?providerConfigId=2&folderPath=blog/2024&page=1
GET /api/images?providerConfigId=1&search=vacation
```

**响应**：

```json
{
  "code": 0,
  "data": {
    "items": [
      {
        "id": 101,
        "provider_config_id": 1,
        "folder_id": 5,
        "original_name": "photo1.jpg",
        "remote_key": "blog/2024/photo1.jpg",
        "preview_remote_key": "blog/2024/_previews/photo1.webp",
        "original_url": "https://raw.githubusercontent.com/user/repo/main/blog/2024/photo1.jpg",
        "preview_url": "https://raw.githubusercontent.com/user/repo/main/blog/2024/_previews/photo1.webp",
        "original_size": 2458763,
        "preview_size": 458291,
        "content_type": "image/jpeg",
        "width": 4000,
        "height": 3000,
        "folder_path": "blog/2024",
        "content_hash": "a1b2c3d4e5f6a7b8",
        "uploaded_at": "2026-12-07 10:00:00",
        "last_synced_at": null,
        "variants_generated": 1,
        "created_at": "2026-12-07 10:00:00",
        "updated_at": "2026-12-07 10:00:00"
      }
    ],
    "total": 156,
    "page": 1,
    "pageSize": 50
  },
  "message": "ok"
}
```

---

### 4.2 图片详情

```
GET /api/images/:id
```

**响应**：返回单条完整 `ImageRecord`（字段与 4.1 的 `items[]` 一致，snake_case）。

---

### 4.3 删除图片

```
DELETE /api/images/:id
```

**后端处理**：

- 删除对象：原图 → 原图 WebP/AVIF → 预览图 → 预览 AVIF（按实际上传的变体为准）
- 原图删除失败：中止，返回 502，保留本地记录，其余文件不删
- 原图删除成功（或本就不存在）：移除本地记录；其余删除失败的文件写入 `deletion_residuals`
- 幂等：远端文件不存在视为删除成功

**响应**：

```json
{
  "code": 0,
  "data": {
    "deleted": true,
    "deletedFiles": 5,
    "residuals": [
      {
        "id": 12,
        "remote_key": "blog/2024/photo1.avif",
        "file_type": "original_variant_avif",
        "status": "pending",
        "error_message": "HTTP 500"
      }
    ]
  },
  "message": "已删除，1 个文件残留待清理"
}
```

---

### 4.4 批量删除

当前没有 `DELETE /api/images/batch` 接口。前端逐张调用 4.3。

---

### 4.5 获取图片链接

当前没有独立的 `GET /api/images/:id/links` 接口。图片记录本身包含：

- `original_url`：原图地址
- `preview_url`：预览地址（省略压缩时等于原图地址）

前端「复制链接」弹窗根据这两个地址替换扩展名，生成原图/预览的 WebP、AVIF 变体链接，以及 Markdown / HTML 代码；`variants_generated` 用于提示变体是否可能 404。

---

### 4.6 派生文件修复

修复历史图片缺失的预览图与原图变体，采用「统计 → 启动异步任务 → 轮询进度」三步。

**统计缺失项**

```
GET /api/images/repair-summary?providerConfigId=1
```

**响应**：

```json
{
  "code": 0,
  "data": { "total": 120, "missingPreview": 35, "missingVariants": 40 },
  "message": "ok"
}
```

**启动修复任务**

```
POST /api/images/repair-tasks
Content-Type: application/json

{ "providerConfigId": 1, "preview": true, "variants": true, "force": false }
```

| 字段 | 类型 | 说明 |
|------|------|------|
| preview | boolean | 补齐预览图 WebP + AVIF |
| variants | boolean | 补齐原图 WebP / AVIF 变体 |
| force | boolean | 忽略已有文件，全部重新生成 |

`preview` 与 `variants` 至少一个为 `true`。同一图床已有运行中的任务时直接返回该任务。图床设置 `generateDerivatives=false` 时，`repair-summary` 返回的缺失数为 0，启动修复返回 400「该图床已关闭派生文件」。

**处理逻辑**：

1. 拉取一次远程列表，用于判断派生文件是否已存在，避免重复上传
2. 按需下载原图 → sharp 转码 → 上传到 `_derived/` 目录
3. 按原图格式跳过冗余变体：原图为 webp 时跳过 webp，gif/avif 跳过 avif
4. 旧记录没有明细时，把远端真实存在的派生文件补入 `variant_details`，避免删除时漏对象
5. 并发 3，单张失败不中断，汇总失败明细

**轮询任务**

```
GET /api/images/repair-tasks/:taskId
```

返回 `status`（running/completed/failed）、`totalImages`、`processedImages`、`updatedImages`、`skippedImages`、`failedCount`、`currentName` 与失败明细。

---

## 5. 文件夹（Folders）

### 5.1 获取文件夹树

```
GET /api/folders/tree?providerConfigId=1
```

**Query 参数**：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| providerConfigId | int | ✅ | 图床 ID |

**响应**：

```json
{
  "code": 0,
  "data": [
    {
      "id": 1,
      "name": "blog",
      "remote_path": "blog",
      "image_count": 50,
      "children": [
        {
          "id": 2,
          "name": "2024",
          "remote_path": "blog/2024",
          "image_count": 30,
          "children": []
        }
      ]
    }
  ],
  "message": "ok"
}
```

---

### 5.2 获取文件夹列表（扁平）

```
GET /api/folders?providerConfigId=1
```

返回当前图床的所有文件夹记录（不组树），字段与 `folders` 表一致：

```json
{
  "code": 0,
  "data": [
    {
      "id": 1,
      "provider_config_id": 1,
      "parent_id": null,
      "name": "blog",
      "remote_path": "blog",
      "image_count": 50,
      "created_at": "2026-12-07 10:00:00",
      "updated_at": "2026-12-07 10:00:00"
    }
  ],
  "message": "ok"
}
```

---

### 5.3 获取某文件夹下的图片

当前没有 `/api/folders/:id/images` 接口。请使用图片列表接口按路径筛选：

```
GET /api/images?providerConfigId=1&folderPath=blog/2024&page=1&pageSize=50
```

也可以按 `folderId` 筛选。详见第 4.1 节。

---

### 5.4 创建文件夹删除任务（异步）

```
POST /api/folders/:id/deletion-tasks
```

立即返回任务快照，后台递归删除该文件夹及子文件夹内全部图片（原图、变体、预览），然后移除已无图片的文件夹记录。

- 同一文件夹已有运行中的任务时直接返回该任务，避免重复删除。
- 单张图片删除失败不会中断整体流程，失败图片及其所属文件夹保留。

**响应**：

```json
{
  "code": 0,
  "data": {
    "taskId": "7f6d2c1e-...",
    "folderId": 3,
    "folderName": "2024",
    "folderPath": "blog/2024",
    "providerConfigId": 1,
    "status": "running",
    "totalImages": 42,
    "processedImages": 0,
    "failedCount": 0,
    "deletedFiles": 0,
    "deletedFolders": 0,
    "currentName": "cover.png",
    "residuals": [],
    "failedImageDetails": [],
    "error": null,
    "startedAt": "2026-12-09T10:00:00.000Z",
    "finishedAt": null
  },
  "message": "删除任务已创建"
}
```

---

### 5.5 查询文件夹删除任务进度

```
GET /api/folder-deletion-tasks/:taskId
```

返回结构同 5.4。`status` 取值：

| 状态 | 说明 |
|------|------|
| `running` | 删除中；`processedImages` 为已成功删除数，`failedCount` 为失败数，`currentName` 为当前处理的文件 |
| `completed` | 已完成；`failedCount > 0` 时 `failedImageDetails` 给出失败原因，`residuals` 为待清理文件 |
| `failed` | 任务整体失败；`error` 给出原因（如图床凭证不可用） |

> 任务保存在服务进程内存中，完成结果保留 30 分钟；服务重启后查询返回 404。

---

## 6. 远程同步（Sync）

### 6.1 触发同步

```
POST /api/sync/:providerConfigId
```

**响应**（同步完成后返回）：

```json
{
  "code": 0,
  "data": {
    "syncLogId": 5,
    "status": "completed",
    "added": 3,
    "updated": 12,
    "removed": 1,
    "warning": null
  },
  "message": "同步完成"
}
```

失败时 `status` 为 `failed`，并附带 `error` 字段。触发列表骤降保护或远程列表不完整时，`status` 仍为 `completed`，`warning` 返回跳过移除的原因。

**后端处理**：

1. 检查该图床是否已有同步任务，有则返回 409 `5001`
2. 创建 `sync_logs`（status=running）
3. `Provider.listObjects()` 拉取远程文件，过滤 `_derived/`、`_previews/`、目录占位与非图片
4. 与本地索引对比：新增、更新（大小变化或 URL 失效时重算链接）、移除
5. 保护：GitHub 返回 `truncated` 或远程数量低于本地 50% 且差额 ≥10 时，跳过移除并写入 `warning_message`
6. 更新 `sync_logs` 为 completed/failed
7. 返回同步结果

### 6.2 查询同步日志

```
GET /api/sync/:providerConfigId/logs
```

返回最近 20 条，字段为数据库 snake_case：

```json
{
  "code": 0,
  "data": [
    {
      "id": 5,
      "provider_config_id": 1,
      "provider_type": "github",
      "sync_type": "manual",
      "status": "completed",
      "error_message": null,
      "warning_message": null,
      "objects_added": 3,
      "objects_updated": 12,
      "objects_removed": 1,
      "started_at": "2026-12-07 14:00:00",
      "completed_at": "2026-12-07 14:00:12",
      "created_at": "2026-12-07 14:00:00"
    }
  ],
  "message": "ok"
}
```

### 6.3 同步日志详情

当前没有 `/api/sync/logs/:id` 详情接口；列表已包含一次同步的完整统计。

> 时间字段：`started_at` / `completed_at` / `created_at` 均为 UTC（`YYYY-MM-DD HH:MM:SS`，无时区后缀），前端按本机时区展示。
> 中断收尾：服务启动时会把上次进程异常退出残留的 `running` 记录更新为 `failed`，`error_message` 为「同步未完成（后端进程中断）」，`completed_at` 记为启动时间。

---

## 7. 健康检查

### 7.1 基础健康检查

```
GET /health
```

**响应**：

```json
{
  "code": 0,
  "data": {
    "status": "ok",
    "time": "2026-12-07T14:30:00.000Z"
  },
  "message": "ok"
}
```

Docker healthcheck 使用该端点，`status=ok` 即视为健康。

### 7.2 详细健康检查

当前没有 `/health/detailed` 接口。数据库、图床、内存等信息不通过健康检查暴露。

---

## 8. WebSocket 接口

### 8.1 连接上传进度

```
WS /ws/progress?taskId=<batchId>&token=<jwt>
```

- 服务端模式必须带 `token`；桌面模式跳过校验
- 缺少 `taskId` 会以 4000 关闭；缺少 token 以 4001 关闭；token 无效以 4003 关闭

**前端建立连接**：

```typescript
const ws = new WebSocket(`ws://localhost:3000/ws/progress?taskId=${batchId}&token=${token}`);
```

**消息格式**：

```json
// 订阅成功
{ "type": "subscribed", "batchId": "...", "code": 0 }

// 心跳
{ "type": "pong" }

// 单文件进度（由 ProgressTracker 推送，无 type 字段）
{
  "batchId": "550e8400-...",
  "fileId": 1,
  "relativePath": "blog/2024/photo1.jpg",
  "status": "uploading",
  "progress": 35
}

// 秒传命中
{
  "batchId": "550e8400-...",
  "fileId": 2,
  "relativePath": "photo2.png",
  "status": "dedup_hit",
  "progress": 100,
  "dedupHit": true,
  "imageId": 101,
  "dedupOriginalUrl": "https://...",
  "dedupPreviewUrl": "https://..."
}

// 文件失败
{
  "batchId": "550e8400-...",
  "fileId": 3,
  "relativePath": "photo3.jpg",
  "status": "failed",
  "progress": 0,
  "error": "GitHub 上传失败: 403"
}

// 批次结束（有 totalFiles / completedFiles / failedFiles 字段）
{
  "batchId": "550e8400-...",
  "status": "completed",
  "totalFiles": 3,
  "completedFiles": 2,
  "failedFiles": 1
}
```

前端按 `fileId` 是否存在区分「文件事件」与「批次事件」；`subscribed` 与 `pong` 忽略。

---

## 9. API 版本管理

### 9.1 路径版本

当前所有接口使用 `/api` 前缀，没有 `/v1` 路径版本；桌面端与 Web 端共用同一套接口。版本变化通过 [13-发布说明](./13-发布说明.md) 记录。

### 9.2 版本兼容策略

- 主版本升级：不兼容变更（删除/重命名字段）
- 次版本升级：向后兼容的新增字段
- 补丁版本：Bug 修复

当前没有 `X-API-Version` 响应头。

---

## 10. 附录

### 10.1 支持的图片格式

| MIME Type | 扩展名 | 说明 |
|-----------|--------|------|
| image/jpeg | .jpg, .jpeg | ✅ 支持 |
| image/png | .png | ✅ 支持，透明通道通过 WebP alphaQuality 保留 |
| image/webp | .webp | ✅ 支持；跳过 WebP 变体 |
| image/gif | .gif | ✅ 支持；预览按动画处理，跳过 AVIF 变体 |
| image/avif | .avif | ✅ 支持；跳过 AVIF 变体 |
| image/tiff | .tif, .tiff | ✅ 支持 |
| image/svg+xml | .svg | ✅ 支持（sharp 栅格化） |
| image/heic | .heic | ❌ 未实现 |

### 10.2 文件大小限制

| 部署方式 | 默认上限 | 说明 |
|----------|----------|------|
| 桌面端 | 50 MB / 单文件 | 可通过配置调整 |
| 服务器 | 50 MB / 单文件 | Nginx/反代需同步配置 `client_max_body_size` |

### 10.3 压缩默认参数

| 参数 | 环境变量 | 默认值 | 说明 |
|------|----------|--------|------|
| 预览最长边 | `PREVIEW_MAX_EDGE` | 1280 | 超过则等比缩放 |
| 预览质量 | `PREVIEW_QUALITY` | 80 | 预览 WebP 与原图 WebP 变体使用；AVIF 固定 55 |
| 跳过阈值 | `PREVIEW_SKIP_BELOW_KB` | 300 | 原图 ≤ 此值且为 Web 友好格式时直接复用原图 |
| 预览格式 | - | webp | 固定输出 WebP；不再单独保留 PNG 预览 |

---

## 11. MVP 增量接口（按实现对齐）

### 11.1 认证

```
GET  /api/auth/status              # { authEnabled, initialized, deployMode }
POST /api/auth/initialize          # { username, password }，仅首次可用
POST /api/auth/login               # { username, password } → { token, username, mustChangePassword }
GET  /api/auth/me                  # { username, mustChangePassword }
POST /api/auth/change-password     # { oldPassword, newPassword } → { token }
```

说明：

- 密码只要求长度 ≥ 8，没有字母+数字的额外校验
- JWT 有效期 7 天
- 使用默认密码 `admin1234` 初始化时 `mustChangePassword=true`；此时除 `/api/auth/me` 与 `/api/auth/change-password` 外，其余受保护接口返回 `403`（业务码 `2007`），改密成功后返回新 token
- 没有独立的 logout 接口，前端清除本地 token 即可
- 没有独立的登录限流；全局限流为 300 次/分钟
- 未认证访问受保护接口返回 `401`，业务码见 §1.3

### 11.2 上传重试

没有后端重试接口。前端把失败项重新加入队列，重新调用 `POST /api/uploads`。

### 11.3 删除残留

```
GET  /api/deletion-residuals?providerConfigId=1&status=pending
POST /api/deletion-residuals/retry
```

说明：

- `GET` 返回 `{ items, total, page, pageSize }`，`status` 可选 `pending` / `resolved`，默认 `pending`
- `POST` 请求体 `{ providerConfigId, ids? }`；`ids` 省略时重试该图床全部 `pending` 残留
- 重试成功、文件已不存在、或 `remote_key` 已被新图片记录占用 → 标记 `resolved`
- 响应返回逐条结果：`{ id, remoteKey, status: 'resolved' | 'failed', error? }`

### 11.4 存储用量统计

```
GET /api/stats/overview?providerConfigId=1
```

响应：

```json
{
  "code": 0,
  "data": {
    "totalImages": 1247,
    "totalSize": 863000000,
    "totalPreviewSize": 100000000,
    "byProvider": [
      { "providerConfigId": 1, "count": 1247, "size": 863000000 }
    ]
  },
  "message": "ok"
}
```

说明：只有统计接口，没有前端用量面板；`providerConfigId` 可选，省略时统计所有图床。

### 11.5 图片列表筛选参数（§4.1 实际支持）

| 参数 | 类型 | 说明 |
|------|------|------|
| `providerConfigId` | int | 必填 |
| `folderId` | int | 按文件夹 ID 筛选 |
| `folderPath` | string | 按远程路径筛选 |
| `search` | string | 文件名搜索 |
| `page` / `pageSize` | int | 分页，默认 1 / 50，最大 200 |
| `trash` | — | 已移除；不再有回收站 |

当前**不支持**按 contentType、日期范围、大小范围筛选或自定义排序；`contentHash` 随图片记录返回。

### 11.6 上传请求实际字段（§3.1）

只有：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `providerConfigId` | string | ✅ | 目标图床 |
| `manifest` | string(JSON) | ✅ | `[{ relativePath }]`，与文件顺序一致 |
| `files` | File[] | ✅ | 图片文件 |

命名策略、冲突策略在图床配置的 `settings` 中设置，不支持单次上传覆盖；去重命中时始终复用已有链接（没有 `dedupStrategy` 开关）。

### 11.7 粘贴上传

无独立接口，复用 `POST /api/uploads`。前端把剪贴板图片命名为 `pasted-<时间戳>.<ext>`，通过 manifest 提交。

---

## 12. 删除语义 v2（已实现）

> 本节汇总删除语义 v2 的接口。实现与 §4.3 / §11.3 一致。

### 12.1 删除图片

```
DELETE /api/images/:id
```

- 不再接受 `remote` 参数；删除即物理删除当前图床文件
- 删除顺序：原图 → 原图 WebP/AVIF → 预览图（WebP）→ 预览 AVIF
- 原图删除失败：返回错误，保留本地记录，不删除其余文件
- 原图删除成功（或本就不存在）：移除本地记录；后续文件失败项写入删除残留
- 幂等：远端文件不存在视为成功

响应示例：

```json
{
  "code": 0,
  "data": {
    "deleted": true,
    "deletedFiles": 5,
    "residuals": [
      {
        "id": 12,
        "remoteKey": "blog/2024/photo1.avif",
        "fileType": "original_variant_avif",
        "error": "HTTP 500"
      }
    ]
  },
  "message": "已删除，1 个文件残留待清理"
}
```

### 12.2 删除残留

```
GET  /api/deletion-residuals?providerConfigId=1&status=pending
POST /api/deletion-residuals/retry
```

`retry` 请求体：

```json
{ "providerConfigId": 1, "ids": [12, 13] }
```

- `ids` 省略时重试该图床全部 `pending` 残留
- 重试成功、文件已不存在、或 `remote_key` 已被新图片记录占用 → 标记 `resolved`
- 响应返回逐条结果：`{ id, remoteKey, status: 'resolved' | 'failed', error? }`

### 12.3 已移除的接口与参数

| 项目 | v2 处理 |
|------|---------|
| `DELETE /api/images/:id?remote=false` | 已移除；删除只有硬删一种 |
| `GET /api/images?trash=true` | 已移除；不再有回收站 |
| `POST /api/images/:id/restore` | 已移除 |
| `DELETE /api/images/:id/purge` | 已移除 |
| 批量删除 | 仍由前端逐张调用 `DELETE /api/images/:id`，逐条汇总残留 |

---

## 13. 对账（Reconcile）

### 13.1 执行对账

`POST /api/reconcile`

请求体：

```json
{
  "providerConfigId": 1,
  "folderPath": "test2"
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| providerConfigId | number | 是 | 图床配置 ID |
| folderPath | string | 否 | 省略表示全库对账；空串表示只在 bucket 根作用域对账 |

响应（`data`）：

```json
{
  "providerConfigId": 1,
  "scope": "folder",
  "folderPath": "test2",
  "scannedObjects": 12,
  "assetCount": 4,
  "counts": {
    "missing": 0,
    "orphan": 0,
    "foreign_original": 0,
    "size_mismatch": 0,
    "legacy_variant": 8
  },
  "scopes": [
    {
      "folderPath": "test2",
      "counts": { "missing": 0, "orphan": 0, "foreign_original": 0, "size_mismatch": 0, "legacy_variant": 8 },
      "items": [
        { "kind": "legacy_variant", "key": "test2/a.webp", "size": 164352, "assetId": 12, "originalName": "a.png", "role": "original", "format": "webp", "note": "旧命名规则下的派生对象，确认后可纳入明细" }
      ]
    }
  ]
}
```

说明：

- 只读接口：不修改数据库，不删除或上传任何远端对象。
- 全库对账按顶层目录分组，`folderPath` 为 `""` 的分组表示 bucket 根作用域；远端存在但本地无记录的顶层目录同样会出现在 `scopes` 中。
- 同一图床并发调用会被拒绝（返回业务错误「该图床已有对账任务在执行」）。
- 五类差异：`missing` / `orphan` / `foreign_original` / `size_mismatch` / `legacy_variant`，详见 [16-对账方案设计](./16-对账方案设计.md)。
- `legacy_variant` 条目携带 `role` / `format`，供处置动作直接写入变种明细。

### 13.2 采纳历史派生对象

`POST /api/reconcile/adopt-legacy`

请求体与 §13.1 一致（`providerConfigId` 必填，`folderPath` 可选，作用域语义相同）。

服务端行为：

- 重跑同作用域对账，只采纳当前远端仍存在的 `legacy_variant` 对象。
- 只处理**原本没有变种明细**的记录；已有明细的记录整体跳过，避免覆盖真实状态。
- 写入 `images.variant_details`（`status: "done"`，`key` / `url` / `bytes` 取自远端对象）；预览 WebP 同时对齐 `preview_remote_key`、`preview_url`、`preview_size`。
- 不修改、不删除任何远端对象；重复调用幂等。

响应（`data`）：

```json
{
  "providerConfigId": 1,
  "folderPath": "test2",
  "adoptedAssets": 4,
  "adoptedVariants": 8,
  "skipped": 0
}
```

- 同一图床并发调用与对账共用互斥，返回「该图床已有对账任务在执行」。

---

## 变更记录

| 版本 | 日期 | 变更 |
|------|------|------|
| v1.7 | 2026-12-10 | 同步日志章节补充时间字段时区约定与启动时中断记录收尾行为 |
| v1.6 | 2026-12-09 | 图床 settings 新增 `generateDerivatives`（默认 true）；补充修复接口在开关关闭时的行为 |
| v1.5 | 2026-12-09 | 图片响应示例移除 `deleted` / `deleted_at`（schema v7 已删除字段） |
| v1.4 | 2026-12-09 | 对账新增 `POST /api/reconcile/adopt-legacy`；`legacy_variant` 条目增加 `role` / `format` |
| v1.3 | 2026-12-09 | 删除语义 v2 已实现：`DELETE /api/images/:id` 硬删；新增删除残留接口；移除 remote/trash/restore/purge |
| v1.2 | 2026-12-09 | 新增 §12 删除语义 v2（待实现）：硬删除、删除残留记录与重试；废止 remote/trash/restore/purge |
| v1.1 | 2026-12-07 | 按实际路由重写上传（multipart manifest）、批次查询、文件夹、补预览、认证、回收站、统计；移除不存在的取消/重试/links/storage 接口 |
| v1.0 | 2026-10-20 | 初版 |
