# syntax=docker/dockerfile:1
# EasyUpload 后端镜像
FROM node:20-bookworm-slim AS base

# sharp / better-sqlite3 原生模块需要的构建工具
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 安装依赖（利用层缓存）
COPY package.json package-lock.json* ./
RUN npm ci

# 复制源码并编译
COPY . .
RUN npm run build

# 数据目录（SQLite、临时文件、日志）
RUN mkdir -p /app/data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/app/data/easyupload.db \
    TEMP_DIR=/app/data/tmp \
    LOG_DIR=/app/data/logs

EXPOSE 3000

# 健康检查
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]
