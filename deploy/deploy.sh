#!/bin/bash
# ============================================================
# 活动上新监控 - 服务器端部署脚本
#
# 用法（在服务器上执行）：
#   bash deploy.sh
#
# 注意：代码需要先上传到服务器（不依赖 GitHub，见部署说明）。
# 本脚本只负责：装 Docker → 配 token → 构建启动 → 开机自启。
# ============================================================

set -e

echo "=============================================="
echo " 活动上新监控 · 服务器部署"
echo "=============================================="
echo ""

# ---------- 1. 检查权限 ----------
if [ "$(id -u)" != "0" ]; then
  echo "[错误] 请用 root 执行：sudo bash deploy.sh"
  exit 1
fi

# ---------- 2. 定位项目目录 ----------
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
echo "[1/5] 项目目录：$APP_DIR"
if [ ! -f "$APP_DIR/src/cli.js" ]; then
  echo "[错误] 没找到项目源码，请确认代码已上传到 $APP_DIR"
  exit 1
fi

# ---------- 3. 读取 PushPlus token ----------
TOKEN="${1:-}"
if [ -z "$TOKEN" ]; then
  read -rp "请输入你的 PushPlus token: " TOKEN
fi
if [ -z "$TOKEN" ]; then
  echo "[错误] 没有提供 token，退出"
  exit 1
fi
echo "[OK] PushPlus token 已获取"
echo ""

# ---------- 4. 安装 Docker ----------
echo "[2/5] 检查/安装 Docker ..."
if ! command -v docker >/dev/null 2>&1; then
  echo "  安装 Docker ..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable docker
  systemctl start docker
else
  echo "  Docker 已安装"
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "  安装 docker compose 插件 ..."
  apt-get update -y >/dev/null 2>&1 || true
  apt-get install -y docker-compose-plugin >/dev/null 2>&1 || true
fi
echo "[OK] Docker 就绪"
echo ""

# ---------- 5. 配置环境 ----------
echo "[3/5] 配置环境变量 ..."
cd "$APP_DIR"
cat > deploy/.env <<EOF
NOTIFY_CHANNEL=pushplus
NOTIFY_TOKEN=$TOKEN
NOTIFY_MODE=new
PUSH_INTERVAL=5
EOF
echo "[OK] 已写入 deploy/.env"
echo ""

# ---------- 6. 构建并启动 ----------
echo "[4/5] 构建并启动容器（首次下载 Chromium，约 3~5 分钟）..."
cd deploy
docker compose up -d --build
echo "[OK] 容器已启动"
echo ""

# ---------- 7. 验证 ----------
echo "[5/5] 验证运行状态 ..."
sleep 10
docker compose ps
echo ""
echo "=============================================="
echo " 部署完成！"
echo "=============================================="
echo ""
echo "容器每 5 分钟自动抓取活动商品，只在有新上架时推送。"
echo ""
echo "常用命令："
echo "  查看日志   docker compose -f $APP_DIR/deploy/docker-compose.yml logs -f"
echo "  查看播报   docker compose -f $APP_DIR/deploy/docker-compose.yml exec listing-monitor cat /app/data/push/latest.txt"
echo "  停止       docker compose -f $APP_DIR/deploy/docker-compose.yml down"
echo ""
