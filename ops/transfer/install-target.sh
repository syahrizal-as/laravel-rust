#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ALLOWLIST_DEST="/etc/jagaserver/transfer-allowlist.json"

install -d -o root -g root -m 0755 /etc/jagaserver
install -d -o root -g root -m 0750 /var/lib/jagaserver/transfer
install -o root -g root -m 0755 "$SCRIPT_DIR/sentinel-transfer" /usr/local/sbin/sentinel-transfer

if [[ ! -f "$ALLOWLIST_DEST" ]]; then
    install -o root -g root -m 0600 "$SCRIPT_DIR/transfer-allowlist.example.json" "$ALLOWLIST_DEST"
    echo "Installed default $ALLOWLIST_DEST (customize sources and remotes before use)"
else
    echo "Preserving existing $ALLOWLIST_DEST"
fi

cat >/etc/sudoers.d/sentinel-transfer <<'EOF'
sentinel_ro ALL=(root) NOPASSWD: /usr/local/sbin/sentinel-transfer *
EOF
chmod 0440 /etc/sudoers.d/sentinel-transfer
visudo -cf /etc/sudoers.d/sentinel-transfer

command -v rclone >/dev/null || echo "WARNING: rclone is not installed on this host."
echo "sentinel-transfer installed. Ensure /usr/local/sbin/sentinel-gateway is also updated from ops/access/sentinel-gateway."
