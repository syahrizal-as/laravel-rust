#!/usr/bin/env bash
set -euo pipefail

if [[ -x /usr/local/sbin/sentinel-transfer ]] && /usr/local/sbin/sentinel-transfer status | grep -q '"status":"running"'; then
    echo "A transfer is still running. Stop it first: sudo /usr/local/sbin/sentinel-transfer stop" >&2
    exit 1
fi

rm -f /etc/sudoers.d/sentinel-transfer /usr/local/sbin/sentinel-transfer
echo "Removed /etc/sudoers.d/sentinel-transfer and /usr/local/sbin/sentinel-transfer."
echo "Note: /etc/jagaserver/transfer-allowlist.json and /var/lib/jagaserver/transfer (logs) were left intact."
