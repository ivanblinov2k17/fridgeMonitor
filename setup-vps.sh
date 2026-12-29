#!/usr/bin/env bash
# One-command demo deploy for a fresh Ubuntu 24.04 VPS (Selectel / any KVM).
# Run as root from the repository directory:
#
#   ADMIN_PASSWORD='придумай-пароль' bash setup-vps.sh
#
# Installs Docker, creates a 2 GB swap file, writes .env with mock mode and a
# week of history on first start, builds the stack and prints the demo URL.

set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root (ssh root@<IP>)."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-/opt/fridgeMonitor}"

if [ -f "$SCRIPT_DIR/docker-compose.local.yml" ]; then
  APP_DIR="$SCRIPT_DIR"
fi

echo "==> Swap 2 GB"
if ! swapon --show | grep -q '/swapfile'; then
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048
  fi
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Packages"
apt-get update -y
apt-get install -y git curl ca-certificates

echo "==> Docker"
if ! command -v docker >/dev/null 2>&1; then
  if curl -fsSL https://get.docker.com -o /tmp/get-docker.sh; then
    sh /tmp/get-docker.sh || true
  fi
fi

if ! command -v docker >/dev/null 2>&1; then
  apt-get install -y docker.io || true
fi

if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y docker-compose-v2 || apt-get install -y docker-compose-plugin || apt-get install -y docker-compose || true
fi

systemctl enable --now docker || true

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker installation failed. Install it manually and rerun the script."
  exit 1
fi

if [ ! -f "$APP_DIR/docker-compose.local.yml" ]; then
  echo "==> Cloning repository into $APP_DIR"
  git clone https://github.com/ivanblinov2k17/fridgeMonitor.git "$APP_DIR"
fi

cd "$APP_DIR"

if [ ! -f .env ]; then
  if [ -z "${ADMIN_PASSWORD:-}" ]; then
    ADMIN_PASSWORD="$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  fi

  cat > .env <<EOF
POLLER=mock
WEB_PORT=80
MOCK_HISTORY_DAYS=7
MOCK_HISTORY_INTERVAL_SECONDS=30
ADMIN_PASSWORD=${ADMIN_PASSWORD}
EOF

  echo "==> Created .env (ADMIN_PASSWORD=${ADMIN_PASSWORD})"
else
  echo "==> .env already exists, keeping it"
fi

COMPOSE_CMD="docker compose"
if ! docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD="docker-compose"
fi

echo "==> Building and starting the stack (first build takes a few minutes)"
$COMPOSE_CMD -f docker-compose.local.yml up -d --build

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
SERVER_IP="${SERVER_IP:-<IP-СЕРВЕРА>}"

echo
echo "Готово!"
echo "  Демо:  http://${SERVER_IP}/"
echo "  Админ: http://${SERVER_IP}/#admin"
grep '^ADMIN_PASSWORD=' .env | sed 's/^ADMIN_PASSWORD=/  Пароль администратора: /'
