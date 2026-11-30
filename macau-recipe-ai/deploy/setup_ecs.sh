#!/usr/bin/env bash
# 澳门风味食谱 AI —— 华为云 ECS（Ubuntu 22.04 / 1 vCPU / 1 GiB）一键部署
# 用法：  cd /opt/macau-recipe-ai && sudo bash deploy/setup_ecs.sh
# 说明：  脚本只安装环境与启动服务，绝不创建或写入 maas_key.txt（Key 需另行放上服务器）。
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="$PROJECT_DIR/.venv"
DEPLOY="$PROJECT_DIR/deploy"

echo "项目目录：$PROJECT_DIR"

if [[ $EUID -ne 0 ]]; then
  echo "请用 sudo 运行： sudo bash deploy/setup_ecs.sh"
  exit 1
fi

echo ""
echo "== 1/7 安装系统依赖 =="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3 python3-venv python3-pip nginx curl unzip

echo ""
echo "== 2/7 建立 Python 虚拟环境并安装依赖 =="
if [[ ! -x "$VENV/bin/python" ]]; then
  python3 -m venv "$VENV"
fi
"$VENV/bin/pip" install --upgrade pip -q
"$VENV/bin/pip" install -r "$PROJECT_DIR/requirements.txt" -q

echo ""
echo "== 3/7 配置 2G swap（1 GiB 内存兜底，避免 AI 调用时被 OOM）=="
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "swap 已启用（2G）"
else
  echo "swap 已存在，跳过"
fi

echo ""
echo "== 4/7 写入 systemd 服务 =="
sed "s|__PROJECT_DIR__|$PROJECT_DIR|g" "$DEPLOY/macau-recipe.service" > /etc/systemd/system/macau-recipe.service
systemctl daemon-reload
systemctl enable macau-recipe.service >/dev/null

echo ""
echo "== 5/7 配置 Nginx 反向代理 =="
# 兜底：Windows 打包的 zip 可能带 600 权限，Nginx(www-data) 读不到静态档会整站 403 无样式
chmod 755 "$PROJECT_DIR"
chmod -R a+rX "$PROJECT_DIR/static"
chmod 600 "$PROJECT_DIR/maas_key.txt" 2>/dev/null || true
if ! runuser -u www-data -- test -r "$PROJECT_DIR/static/style.css"; then
  echo "[错误] www-data 仍无法读取 static/style.css，请检查目录权限"
  exit 1
fi
echo "静态资源权限 OK（www-data 可读）"
sed "s|__PROJECT_DIR__|$PROJECT_DIR|g" "$DEPLOY/nginx-macau.conf" > /etc/nginx/sites-available/macau-recipe
ln -sf /etc/nginx/sites-available/macau-recipe /etc/nginx/sites-enabled/macau-recipe
rm -f /etc/nginx/sites-enabled/default
nginx -t

echo ""
echo "== 6/7 检查 maas_key.txt =="
if [[ ! -f "$PROJECT_DIR/maas_key.txt" ]]; then
  echo "[注意] 尚未找到 maas_key.txt，网站会进入演示模式（无 AI 对话）。"
  echo "       请按 deploy/部署操作清单.md 写入华为云 MaaS Key 后执行："
  echo "       sudo systemctl restart macau-recipe"
else
  chmod 600 "$PROJECT_DIR/maas_key.txt"
  echo "maas_key.txt 已就位，权限已设为 600"
fi

echo ""
echo "== 7/7 启动服务 =="
systemctl restart macau-recipe.service
systemctl restart nginx
sleep 2

echo ""
echo "---- 服务状态 ----"
systemctl --no-pager status macau-recipe.service | head -n 12 || true

echo ""
echo "---- 本机自检 ----"
curl -s -o /dev/null -w "首页 HTTP %{http_code}\n" http://127.0.0.1/ || true
printf "静态样式 HTTP "
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1/static/style.css || true
printf "状态接口："
curl -s --max-time 8 http://127.0.0.1/api/status | head -c 400 || true
echo ""

echo ""
echo "完成。浏览器打开 http://<ECS公网IP>/ 测试。"
echo "查看日志： sudo journalctl -u macau-recipe -f"
