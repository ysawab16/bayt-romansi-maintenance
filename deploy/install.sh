#!/usr/bin/env bash
# Installs (or updates) the maintenance system on a fresh Ubuntu 22.04/24.04 server,
# e.g. an Oracle Cloud "Always Free" VM. Run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/ysawab16/bayt-romansi-maintenance/main/deploy/install.sh | sudo bash -s -- DOMAIN [EMAIL]
#
# DOMAIN : the name that points to this server (e.g. baytromansi.duckdns.org or maintenancebaytromansi.com)
# EMAIL  : optional, used by Let's Encrypt for certificate expiry notices
#
# Running it again later updates the app to the latest version on GitHub; data is kept.
set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"
REPO_URL="${REPO_URL:-https://github.com/ysawab16/bayt-romansi-maintenance.git}"
APP_DIR=/opt/maintenance-app
DATA_DIR=/var/lib/maintenance
APP_USER=maintenance

say() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mخطأ: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "شغّل السكربت بصلاحية الجذر (sudo)."
[ -n "$DOMAIN" ] || die "اكتب اسم النطاق بعد الأمر، مثال: sudo bash install.sh baytromansi.duckdns.org"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "اسم النطاق غير صالح: $DOMAIN"
DOMAIN="${DOMAIN,,}"

say "1/7 تحديث النظام وتثبيت الأدوات"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git nginx certbot python3-certbot-nginx build-essential python3 iptables-persistent

say "2/7 تثبيت Node.js 22"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

say "3/7 تنزيل النظام من GitHub"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --depth 1 origin main
  git -C "$APP_DIR" reset --hard origin/main
else
  rm -rf "$APP_DIR"
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"
npm ci --omit=dev
mkdir -p "$DATA_DIR"
chown -R "$APP_USER":"$APP_USER" "$DATA_DIR"
chown -R root:root "$APP_DIR"

say "4/7 تشغيل النظام كخدمة دائمة"
sed -e "s#^User=.*#User=$APP_USER#" \
    -e "s#^WorkingDirectory=.*#WorkingDirectory=$APP_DIR#" \
    -e "s#^Environment=DATA_DIR=.*#Environment=DATA_DIR=$DATA_DIR#" \
    -e "s#^ExecStart=.*#ExecStart=$(command -v node) server/index.js#" \
    deploy/maintenance.service > /etc/systemd/system/maintenance.service
systemctl daemon-reload
systemctl enable maintenance >/dev/null
systemctl restart maintenance
for _ in $(seq 1 20); do curl -fs http://127.0.0.1:3000/api/health >/dev/null && break; sleep 1; done
curl -fs http://127.0.0.1:3000/api/health >/dev/null || { journalctl -u maintenance -n 40 --no-pager; die "لم تبدأ الخدمة."; }

say "5/7 إعداد Nginx"
sed -e "s#maintenancebaytromansi.com www.maintenancebaytromansi.com#$DOMAIN#" deploy/nginx.conf > /etc/nginx/sites-available/maintenance
ln -sf /etc/nginx/sites-available/maintenance /etc/nginx/sites-enabled/maintenance
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

say "6/7 فتح المنفذين 80 و443 في جدار حماية الخادم"
# Oracle's Ubuntu images ship iptables rules that reject everything except SSH.
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 1 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1 || true

say "7/7 شهادة HTTPS مجانية من Let's Encrypt"
if [ -n "$EMAIL" ]; then MAIL_ARGS=(-m "$EMAIL"); else MAIL_ARGS=(--register-unsafely-without-email); fi
if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${MAIL_ARGS[@]}"; then
  URL="https://$DOMAIN"
else
  URL="http://$DOMAIN"
  printf '\n\033[1;31mتعذّر إصدار شهادة HTTPS.\033[0m تأكد أن النطاق %s يشير إلى عنوان هذا الخادم، وأن المنفذين 80 و443 مفتوحان في Oracle (Security List)، ثم أعد تشغيل السكربت.\n' "$DOMAIN"
fi

printf '\n\033[1;32mتم التثبيت.\033[0m افتح: %s\n' "$URL"
if [ -f "$DATA_DIR/initial-admin-password.txt" ]; then
  cat "$DATA_DIR/initial-admin-password.txt"
else
  echo "حساب المدير موجود مسبقًا، فكلمة مروره لم تتغير."
fi
