#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ALLOWLIST_DEST="/etc/jagaserver/ops-allowlist.json"

install -d -o root -g root -m 0755 /etc/jagaserver
install -d -o root -g root -m 0750 /etc/jagaserver/git
install -o root -g root -m 0755 "$SCRIPT_DIR/sentinel-ops" /usr/local/sbin/sentinel-ops

if [[ ! -f "$ALLOWLIST_DEST" ]]; then
    install -o root -g root -m 0600 "$SCRIPT_DIR/ops-allowlist.example.json" "$ALLOWLIST_DEST"
    echo "Installed default $ALLOWLIST_DEST (customize apps before use)"
else
    echo "Preserving existing $ALLOWLIST_DEST"
fi

cat >/etc/sudoers.d/sentinel-ops <<'EOF'
sentinel_ro ALL=(ALL) NOPASSWD: /usr/local/sbin/sentinel-ops *
EOF
chmod 0440 /etc/sudoers.d/sentinel-ops
visudo -cf /etc/sudoers.d/sentinel-ops

echo "sentinel-ops installed. Ensure /usr/local/sbin/sentinel-gateway is also updated from ops/access/sentinel-gateway."
