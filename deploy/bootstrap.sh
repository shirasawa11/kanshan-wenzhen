#!/usr/bin/env bash
#
# 看山问诊 · 云主机初始化
#
# 只做环境准备，不碰代码：
#   1. 装 Node.js 22
#   2. 装 Nginx + certbot
#   3. 建运行用户 kanshan 与目录 /srv/kanshan
#   4. 开防火墙 22/80/443
#
# 用法（在服务器上，root）：
#   bash bootstrap.sh
#
# 幂等：重复执行不会破坏已装好的环境。

set -euo pipefail

log() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\n\033[1;33m!! %s\033[0m\n' "$*"; }

if [[ $EUID -ne 0 ]]; then
  echo "请用 root 运行：sudo bash bootstrap.sh" >&2
  exit 1
fi

log "更新 apt 索引"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y

log "安装基础依赖"
apt-get install -y curl ca-certificates gnupg ufw nginx certbot python3-certbot-nginx git

log "安装 Node.js 22（NodeSource）"
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
else
  warn "已检测到 Node $(node -v)，跳过安装"
fi
node -v
npm -v

log "创建运行用户与目录"
if ! id -u kanshan >/dev/null 2>&1; then
  useradd --system --create-home --shell /usr/sbin/nologin kanshan
fi
mkdir -p /srv/kanshan
chown -R kanshan:kanshan /srv/kanshan

log "配置防火墙"
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw allow 80/tcp >/dev/null 2>&1 || true
ufw allow 443/tcp >/dev/null 2>&1 || true
# 只在未启用时开启，避免非交互环境下卡在确认提示
if ufw status | grep -q "Status: inactive"; then
  ufw --force enable
fi
ufw status

log "启用 Nginx"
systemctl enable --now nginx
systemctl is-active nginx

log "内存检查（Next 构建建议 >= 2G，1G 会 OOM）"
free -h || true
mem_kb=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
if [[ -n "${mem_kb:-}" ]] && (( mem_kb < 1900000 )); then
  warn "内存不足 2G，建议加 2G swap："
  cat <<'EOF'
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
EOF
fi

log "完成。下一步："
cat <<'EOF'
  1. 上传代码：本机执行 deploy/upload.ps1 -Host <IP或域名> -User root
  2. 配置环境变量：sudo -u kanshan nano /srv/kanshan/.env.local
  3. 构建：cd /srv/kanshan && sudo -u kanshan npm ci && sudo -u kanshan npm run build
  4. 启动：sudo cp deploy/kanshan.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now kanshan
  5. Nginx 与证书：见 deploy/README.md 第 6 步
EOF
