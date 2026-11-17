/** @type {import('next').NextConfig} */
const nextConfig = {
  // 云托管（Docker）镜像只带精简依赖：产物在 .next/standalone/，用 node server.js 启动。
  // 对云主机的 `next start` 无影响，两条部署路径共用同一份构建配置。
  // ⚠️ standalone 的产物追踪不会覆盖"运行时 fs 读取"的文件（cases/precomputed/**），
  //    必须在 Dockerfile 里显式 COPY，否则 L3 缓存全部落空、演示退化为真实调用。
  output: 'standalone',
  experimental: {
    serverActions: { bodySizeLimit: '2mb' },
  },
};

export default nextConfig;
