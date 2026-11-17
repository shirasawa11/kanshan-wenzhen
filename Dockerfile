# 看山问诊 · 容器镜像（腾讯云开发 CloudBase 云托管 / 任意 Docker 主机）
#
# 为什么用云托管而不是云函数/静态托管：
#   · 静态托管 = 必须 output:'export'，/api/* 全没了，而且 ZHIHU_ACCESS_SECRET 会被打进浏览器包
#   · 云函数   = 每个 /api/* 拆成一个函数，4 条 SSE 流 + 共享 pipeline 会散架
#   · 云托管   = 容器，支持 SSE 长连接、无请求超时限制，正好对上"问诊一次跑 60~120 秒"
#
# 构建：docker build -t kanshan .
# 运行：docker run -p 3000:3000 --env-file .env.local kanshan

# ---------- 1. 依赖 ----------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---------- 2. 构建 ----------
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# 注意：构建期不需要任何密钥。密钥只在运行时从容器环境变量注入。
RUN npm run build

# ---------- 3. 运行 ----------
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup -g 1001 -S nodejs \
 && adduser -S -u 1001 -G nodejs nextjs

# standalone 自带精简 node_modules 与 server.js
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# 预计算缓存必须显式拷贝：standalone 的产物追踪只跟 import，
# 跟不到 src/lib/cache.ts 里 process.cwd()/cases/precomputed 的运行时读取。
# 少了这批文件 → L3 全落空 → 每次问诊真实消耗 2 次直答 + 14 条检索。
COPY --from=builder --chown=nextjs:nodejs /app/cases ./cases

# L2 文件缓存目录。容器文件系统是临时的，重启/扩缩容即丢，可以接受：
# L3 预计算仍在，真实调用不会因此增加。
RUN mkdir -p /app/.cache && chown -R nextjs:nodejs /app/.cache

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
