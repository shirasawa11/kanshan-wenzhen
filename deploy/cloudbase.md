# CloudBase（云开发）部署

> 目标：把看山问诊部署到腾讯云开发 CloudBase，公网 HTTPS 可访问，**不碰服务器、不装 Nginx**。
> 形态：**云托管（容器）** ← 仓库根目录的 `Dockerfile` 就是入口。

## 0. 一分钟结论

CloudBase 有三条路，只有一条适合这个项目：

| 方式 | 能用吗 | 原因 |
| :-- | :-- | :-- |
| 静态网站托管 | ❌ | 必须 `output: 'export'`，`/api/*` 全部消失；而且 `ZHIHU_ACCESS_SECRET` 会被打进浏览器包 = 公开泄露密钥 |
| 云函数（SCF） | ❌ 勉强 | 每个路由拆成独立函数；本项目 4 条 SSE 流 + 共享 pipeline，拆完路由和中间件全要重写 |
| **云托管（容器）** | ✅ | 官方明确写「支持长连接（SSE/WebSocket）、无超时限制」。问诊一次要跑 60~120 秒，正好要这个 |

依据：腾讯云开发官方迁移指南 [从 Vercel 迁移](https://docs.cloudbase.net/quick-start/migration/vercel) 里
「Next.js SSR → 云托管 + Dockerfile」「云托管：长连接、无超时限制」「云函数：最长 900s」。

## 1. 前置准备

| # | 事项 | 说明 |
| --: | :-- | :-- |
| 1 | 腾讯云账号 | 完成实名认证 |
| 2 | 开通云开发 CloudBase | <https://console.cloud.tencent.com/tcb> 开通，建一个环境 |
| 3 | 环境 ID | 形如 `env-xxxxxxxx`，控制台首页可见，后面 `-e` 都要用 |
| 4 | CloudBase CLI | `npm i -g @cloudbase/cli`，然后 `tcb login`（会弹浏览器授权） |

> CLI 装在本机。`tcb login` 是交互式的，必须你本人扫码/授权，我这边代不了。

## 2. 部署五步

### 第 1 步：确认镜像能构建（可选，但建议）

本机没装 Docker 也能跳过——云托管是在云端构建的。装了 Docker 的话先本地验一遍：

```powershell
docker build -t kanshan .
docker run --rm -p 3000:3000 -e ZHIHU_ACCESS_SECRET=<你的secret> kanshan
# 另一个窗口
curl -s -o /dev/null -w "%{http_code}`n" http://127.0.0.1:3000     # 期望 200
```

### 第 2 步：部署

在**项目根目录**（有 `Dockerfile` 的那层）执行：

```powershell
tcb cloudrun deploy -e <envId> -s kanshan --source .
```

`--source .` 传的是**本地目录**，所以：

- `cases/precomputed/*.json`（L3 预计算缓存）会自动带上 —— 前提是 `.dockerignore` 没排除它（现在没排除）
- `.env.local` 会被 `.dockerignore` 排除，**不会**进镜像

云端会依次执行 `npm ci` → `next build` → 打镜像，首次大约 5~10 分钟。

### 第 3 步：配环境变量（控制台）

「云托管 → kanshan → 服务配置 → 环境变量」：

```
ZHIHU_ACCESS_SECRET=<必填>
ZHIHU_OAUTH_APP_ID=<拿到凭据后填>
ZHIHU_OAUTH_APP_KEY=<拿到凭据后填>
ZHIHU_OAUTH_REDIRECT_URI=https://<你的域名>/api/auth/callback
```

> ⚠️ 环境变量改完要**重新部署或重启实例**才生效（容器是启动时读环境变量）。

### 第 4 步：确认端口与实例数（控制台）

- **服务端口**：`3000`。镜像里 Next 监听 3000（`EXPOSE 3000` + `PORT=3000`），控制台填别的会 502。
- **最小实例数 MinNum**：演示期设成 **1**。设 0 会有冷启动，评委第一次点进来等十几秒很伤体验。
  代价是常驻实例持续计费，价格见[官方价格文档](https://cloud.tencent.com/document/product/876/127357)。
- **最大实例数 MaxNum**：设 **1** 就行。见下面「坑 3」。

### 第 5 步：拿域名

控制台「云托管 → kanshan」会给出默认访问域名，形如
`https://<envId>-kanshan.<地域>.run.tcloudbase.com`（以控制台显示为准）。

两种用法：

- **直接用默认域名**：省掉买域名 + 备案，够演示用
- **绑自定义域名**：控制台「域名管理」绑定。大陆地域的自定义域名要走 **ICP 备案**，
  默认的 `*.tcloudbase.com` 域名不用 —— 这条按通用规则写，绑定页会给你明确要求，以控制台为准

## 3. 验收

| 检查 | 命令 | 期望 |
| :-- | :-- | :-- |
| 首页 | `curl -I https://你的域名` | `200` |
| 历史页 | `curl -I https://你的域名/history` | `200` |
| 登录态接口 | `curl https://你的域名/api/me` | `{"authenticated":false,"oauthAvailable":false}` |
| 密钥没泄露 | 浏览器 F12 → Sources 搜 `ZHIHU` | 搜不到 |
| SSE 不被缓冲 | 跑一次问诊 | 进度逐条出现，不是卡住后一次性弹出 |
| 零网络 Demo | 见下 | 不消耗直答 |

「零网络」要在能进容器的地方验。云托管可以开 Web 终端，或本地 `docker run` 后：

```bash
npm run precompute -- --verify      # 期望：网络调用 0 次
```

## 4. 和云主机怎么选

| 维度 | 云主机（deploy/README.md） | 云托管（本文） |
| :-- | :-- | :-- |
| 上线耗时 | 买机器 + 装环境 + 证书 ≈ 1~2 小时 | 一条 `tcb cloudrun deploy`，首次 10 分钟 |
| 域名 | 自己买 + 大陆地域要 **ICP 备案**（1~20 工作日，时间不可控） | 默认域名立即可用；自建域名才需备案 |
| HTTPS | 自己跑 certbot | 平台自动 |
| SSE | 要在 Nginx 写 `proxy_buffering off`（漏了就卡） | 原生支持，不用配 |
| 更新 | 重跑 `upload.ps1` + 重启 | 重新 `tcb cloudrun deploy` |
| 排障 | `journalctl` 直读，最透明 | 控制台日志，隔一层 |
| 成本 | 固定一台机器的钱 | 按规格 × 实例数计费，MinNum=1 有常驻费用 |
| 冷启动 | 无 | MinNum=0 时有，所以演示期设 1 |

**建议**：如果域名还没备案，云托管是更快上线的路（默认域名免备案）。
如果机器已经买了、习惯 SSH 直连排障，云主机也不亏——两条路共用同一份构建配置，随时能切。

## 5. 坑

1. **`.env.local` 绝不能进镜像。** `.dockerignore` 已排除。改这个文件前先想清楚：
   镜像层里的东西删不掉，私有仓库也一样。
2. **预计算缓存被排除 = 演示变真调用。** Dockerfile 里那行 `COPY … /app/cases ./cases` 不能删。
   `output: 'standalone'` 的产物追踪只跟 `import`，跟不到 `src/lib/cache.ts` 里
   `process.cwd()/cases/precomputed` 的运行时读取。
3. **实例数 > 1 时 L2 缓存不共享。** `.cache/` 在每个容器各存各的，直答配额可能被重复消耗。
   演示期 `MaxNum=1` 最稳。
4. **容器文件系统是临时的。** 重启即丢 `.cache/`（L2）。可接受：L3 预计算还在，真实调用不会因此增加。
   二期「服务端历史」若要做，不能靠容器文件系统，要落数据库或云存储。
5. **构建不通过先看是不是缺 lockfile。** 镜像里用 `npm ci`，`package-lock.json` 必须在仓库里。
6. **改 prompt 后忘了重新预计算。** 改 `src/lib/prompts/**` 会让 L3 全部失效，
   必须在提交前重跑 `npm run precompute`，否则镜像里带的是旧缓存。
