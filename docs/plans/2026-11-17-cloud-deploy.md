# 云主机部署方案（含二期：服务端历史）

> 状态：部署脚本已就绪，等待作者提供服务器（2026-11-17）
> 关联：`deploy/README.md`（操作手册）· `docs/PLAN.md §2.6`（部署路径）

## 1. 决策

作者选择**云主机**方案（官方允许三条路径，另两条是 CloudBase、知乎 AiWorks）。

选它的直接好处：

- **可以用数据库/文件持久化**，历史记录可跨设备；
- 不依赖平台对「无数据库写入」的限制；
- 回调地址、证书、进程都在自己手里，排障路径短。

代价：运维自己做（系统更新、证书续期、进程守护）。

## 2. 拓扑

```
浏览器 ──HTTPS──> Nginx(443) ──proxy──> Next.js `next start` (127.0.0.1:3000)
                     │                        │
                  certbot 证书              systemd 守护
                     │                        │
                  /api/ 关闭缓冲 ◄──── SSE（问诊进度）
```

- 单进程单实例。**这是刻意的**：官方 OAuth 文档允许「常驻单进程 Demo
  用进程内 Map 保存会话标识、OAuth Token、过期时间和用户身份」（`hackathon-oauth.md` 第 47 行）。
  多实例才需要共享会话存储。
- 一期历史仍在浏览器 `localStorage`，服务端零持久化状态；因此部署不依赖数据库。

## 3. 一期交付范围（本次）

| 内容 | 位置 |
| :-- | :-- |
| 初始化脚本（Node 22 / Nginx / certbot / 用户 / 防火墙） | `deploy/bootstrap.sh` |
| 打包上传脚本（含预计算缓存，排除 node_modules 等） | `deploy/upload.ps1` |
| systemd 守护 | `deploy/kanshan.service` |
| Nginx 反代（含 SSE 关缓冲） | `deploy/nginx.conf.example` |
| 生产环境变量模板 | `.env.production.example` |
| 操作手册 | `deploy/README.md` |

## 4. 二期：服务端历史（待 OAuth 凭据到位后做）

**前置**：必须能拿到登录身份（`uid`）。没有 OAuth，服务端无法区分"谁的历史"，
所以二期与 OAuth 凭据强绑定。

设计（不引入数据库）：

| 组件 | 做法 | 依据 |
| :-- | :-- | :-- |
| 会话 | 进程内 `Map<sid, {uid, token, expiresAt}>`，浏览器只拿 `HttpOnly; Secure` 的 `sid` | 官方 OAuth 文档第 47 行明确允许单进程内存会话 |
| 历史存储 | `data/history/<uid>.json`，写入用「临时文件 + rename」保证原子性 | 单机足够；换 Postgres 时只替换这一层 |
| 接口 | `GET/POST/DELETE /api/history`，全部经会话鉴权 | — |
| 前端 | `src/lib/history.ts` 增加 server 适配器，按 `HISTORY_BACKEND` 切换 | 页面与组件不变 |

风险：
- 进程重启会丢会话（用户需重新登录）——单实例演示可接受；
- `data/` 目录必须纳入备份与磁盘监控；
- 多实例部署时该方案失效，需要换 Redis/DB。

## 5. 你这边的三个动作

1. **买机器 + 域名**：Ubuntu 24.04、2 核 2G 起；域名加 A 记录指向公网 IP。
2. **跑初始化**：`scp deploy/bootstrap.sh root@IP:/root/` → `bash /root/bootstrap.sh`。
3. **告诉我两件事**：域名、是否已经能 SSH 登录（我不需要你的密码，命令你自己执行，我负责给命令与验收）。

DNS 没生效之前不要跑 certbot——证书申请必然失败，而且会消耗 Let's Encrypt 的失败配额。

## 6. 验收标准

| # | 检查 | 判据 |
| --: | :-- | :-- |
| 1 | 首页 | `curl -I https://域名` → 200 |
| 2 | 历史页 | `curl -I https://域名/history` → 200 |
| 3 | 登录态 | `curl https://域名/api/me` → 200 且 `oauthAvailable:false`（未配凭据时） |
| 4 | SSE | 浏览器问诊时日志逐条出现，不积压 |
| 5 | 离线缓存 | 服务器上 `precompute --verify` → 网络调用 0 |
| 6 | 重启自愈 | `sudo reboot` 后首页自动可用 |
| 7 | 证书 | `https://` 无警告，`http://` 301 跳转 |
