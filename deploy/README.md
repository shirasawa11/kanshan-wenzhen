# 云主机部署

> 目标：把看山问诊部署到一台 Ubuntu 云主机，公网 HTTPS 可访问，重启后自动拉起。
> 部署形态：**Nginx 反向代理 → Next.js（`next start`）→ systemd 守护**。不引入数据库、不引入容器。

## 0. 为什么这么选

- **不引入数据库**：一期历史存在浏览器 `localStorage`，服务端零持久化状态，部署最简单。
  二期若要跨设备历史，官方允许"常驻单进程用进程内 Map 保存会话"，本机落 JSON 文件即可，
  依旧不需要数据库（见 `docs/plans/2026-11-17-cloud-deploy.md`）。
- **不用 Docker**：一台机器、一个进程，systemd 比容器少一层排障成本；
  想用 Docker 也能照第 3 步的 Node 版本要求自己包。
- **必须 HTTPS**：知乎 OAuth 的回调地址需要公网 HTTPS，且要与后台登记值逐字符一致。

## 1. 你要准备的

| # | 事项 | 说明 |
| --: | :-- | :-- |
| 1 | 云主机 | Ubuntu 24.04 / 22.04，**2 核 2G 起**（Next 构建吃内存，1G 会 OOM） |
| 2 | 公网 IP | 记下来，加进安全组放行 22 / 80 / 443 |
| 3 | 域名 | 一个二级域名即可，加 **A 记录**指向该 IP，等 DNS 生效 |
| 4 | SSH 登录方式 | root 密码或密钥（第一次登录用） |

DNS 生效检查（在你本机）：

```powershell
nslookup 你的域名
```

返回的 IP 与云主机公网 IP 一致才算生效。没生效之前申请证书一定失败。

## 2. 初始化服务器（在服务器上跑一次）

把本目录的 `bootstrap.sh` 传上去并执行：

```bash
# 在你本机（PowerShell）
scp deploy/bootstrap.sh root@<公网IP>:/root/

# 在服务器上
ssh root@<公网IP>
bash /root/bootstrap.sh
```

脚本做四件事：装 Node 22、装 Nginx 与 certbot、建 `kanshan` 运行用户、
开防火墙（22/80/443）。它**不碰你的代码**。

## 3. 上传代码（在你本机）

代码已在**私有** GitHub 仓库，服务器可以直接 `git clone`（需在该机器上配 deploy key）：
`sudo -u kanshan git clone <仓库地址> /srv/kanshan`。
不想在服务器配密钥，就用打包上传——本目录的 `upload.ps1` 会：

1. 打一个 `kanshan.tar.gz`（排除 `node_modules` / `.next` / `.cache` / `.env.local`）
2. `scp` 到服务器 `/srv/kanshan`
3. 在服务器上解包

```powershell
.\deploy\upload.ps1 -Host 你的域名或IP -User root
```

> ⚠️ **预计算缓存必须单独传**：`cases/precomputed/*.json` 被 `.gitignore` 排除，
> 不在包里的白名单中也没有——脚本会单独把它一起打包。
> 少了这批文件，Demo 会退化成真实调用（每次问诊 2 次直答 + 十几条检索）。

## 4. 配置环境变量（在服务器上）

```bash
sudo -u kanshan nano /srv/kanshan/.env.local
```

内容照 `.env.production.example` 填。**最少要填 `ZHIHU_ACCESS_SECRET`**；
OAuth 三个变量拿到 App ID / App Key 之后再补。

## 5. 构建并启动（在服务器上）

```bash
cd /srv/kanshan
sudo -u kanshan npm ci                 # 含 devDependencies，构建需要
sudo -u kanshan npm run build
sudo cp deploy/kanshan.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kanshan
sudo systemctl status kanshan --no-pager
```

看到 `active (running)` 后，本机自测：

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000
```

应返回 `200`。

## 6. 配 Nginx 与证书（在服务器上）

```bash
sudo cp /srv/kanshan/deploy/nginx.conf.example /etc/nginx/sites-available/kanshan
sudo sed -i 's/你的域名/实际域名/g' /etc/nginx/sites-available/kanshan
sudo ln -sf /etc/nginx/sites-available/kanshan /etc/nginx/sites-enabled/kanshan
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d 实际域名
```

`certbot` 会自动改 Nginx 配置并申请证书，选「自动重定向到 HTTPS」。

## 7. 验证

| 检查 | 命令 | 期望 |
| :-- | :-- | :-- |
| 首页 | `curl -I https://域名` | `200` |
| 历史页 | `curl -I https://域名/history` | `200` |
| 登录态接口 | `curl https://域名/api/me` | `{"authenticated":false,"oauthAvailable":false}` |
| SSE 不被缓冲 | 浏览器跑一次问诊，应逐条出现日志 | 进度条不是"卡住后一次性弹出" |
| 零网络 Demo | `npm run precompute -- --verify`（服务器上） | `网络调用 0` |

> SSE 的 `proxy_buffering off` 已经写进 `nginx.conf.example`。
> 少了这一行，问诊进度会积压到最后一次性显示——排查起来非常像"接口挂了"。

## 8. 更新代码

```powershell
# 本机
.\deploy\upload.ps1 -Host 域名 -User root
```

```bash
# 服务器
cd /srv/kanshan
sudo -u kanshan npm ci && sudo -u kanshan npm run build
sudo systemctl restart kanshan
```

## 9. 排障速查

| 现象 | 先看 |
| :-- | :-- |
| 502 Bad Gateway | `systemctl status kanshan`；`journalctl -u kanshan -n 100` |
| 构建 OOM（Killed） | 加 swap：`fallocate -l 2G /swapfile && mkswap /swapfile && swapon /swapfile` |
| 证书申请失败 | DNS 是否已解析到本机；80 端口是否被安全组拦住 |
| 问诊进度卡住 | Nginx 是否漏了 `proxy_buffering off` |
| 登录报「登录会话不存在」 | 回调地址与后台登记值是否逐字符一致（含尾部斜杠） |
