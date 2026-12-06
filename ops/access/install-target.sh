#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AUTH_KEYS="/home/sentinel_ro/.ssh/authorized_keys"

install -o root -g root -m 0755 "$SCRIPT_DIR/sentinel-access" /usr/local/sbin/sentinel-access
install -o root -g root -m 0755 "$SCRIPT_DIR/sentinel-gateway" /usr/local/sbin/sentinel-gateway

cat >/etc/sudoers.d/sentinel-access <<'EOF'
sentinel_ro ALL=(root) NOPASSWD: /usr/local/sbin/sentinel-access *
EOF
chmod 0440 /etc/sudoers.d/sentinel-access
visudo -cf /etc/sudoers.d/sentinel-access

if [[ -f "$AUTH_KEYS" ]]; then
    if [[ ! -f "${AUTH_KEYS}.pre-gateway.bak" ]]; then
        cp -p "$AUTH_KEYS" "${AUTH_KEYS}.pre-gateway.bak"
    fi
    sed -i 's|command="/usr/local/sbin/sentinel-collector snapshot"|command="/usr/local/sbin/sentinel-gateway"|g' "$AUTH_KEYS"
    echo "Updated $AUTH_KEYS (backup at ${AUTH_KEYS}.pre-gateway.bak)"
else
    echo "WARNING: $AUTH_KEYS not found; update authorized_keys manually."
fi

echo "sentinel-access and sentinel-gateway installed successfully."
