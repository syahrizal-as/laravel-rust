#!/usr/bin/env bash
set -euo pipefail

AUTH_KEYS="/home/sentinel_ro/.ssh/authorized_keys"

if [[ -f "${AUTH_KEYS}.pre-gateway.bak" ]]; then
    cp -p "${AUTH_KEYS}.pre-gateway.bak" "$AUTH_KEYS"
    echo "Restored $AUTH_KEYS from ${AUTH_KEYS}.pre-gateway.bak"
elif [[ -f "$AUTH_KEYS" ]]; then
    sed -i 's|command="/usr/local/sbin/sentinel-gateway"|command="/usr/local/sbin/sentinel-collector snapshot"|g' "$AUTH_KEYS"
    echo "Reverted command= in $AUTH_KEYS to sentinel-collector snapshot"
fi

rm -f /etc/sudoers.d/sentinel-access /usr/local/sbin/sentinel-access /usr/local/sbin/sentinel-gateway
echo "Rollback complete."
