#!/usr/bin/env bash
set -euo pipefail

cd /opt/soft-windows
test "$(id -u)" -eq 0
test -s dist/index.html
node_bin="$(command -v node)"
test -x "$node_bin"
caddy validate --config deploy/Caddyfile --adapter caddyfile
if ! id soft-windows >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /var/lib/soft-windows --shell /usr/sbin/nologin soft-windows
fi

install -d -m 0700 /etc/soft-windows
if [[ ! -e /etc/soft-windows/server.env ]]; then
  (
    umask 077
    awk '/^(PORT|BIND_HOST|NODE_ENV|DATA_COLLECTION_ENABLED|CONSENT_VERSION|DATA_DIR|ALLOWED_ORIGINS|ADMIN_LOGIN_URL|TELEGRAM_FULL_LEADS_ENABLED|TELEGRAM_NOTIFICATIONS_ENABLED)=/' \
      .env.example > /etc/soft-windows/server.env
  )
fi
sed "s|ExecStart=/usr/bin/node |ExecStart=$node_bin |" deploy/soft-windows.service > /etc/systemd/system/soft-windows.service
systemd-analyze verify /etc/systemd/system/soft-windows.service
systemctl daemon-reload
systemctl enable --now soft-windows.service
curl --silent --show-error --fail --retry 8 --retry-connrefused --retry-delay 1 http://127.0.0.1:3000/api/health

if [[ -f /etc/caddy/Caddyfile && ! -e /etc/caddy/Caddyfile.before-soft-windows ]]; then
  cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-soft-windows
fi
install -m 0644 deploy/Caddyfile /etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy
