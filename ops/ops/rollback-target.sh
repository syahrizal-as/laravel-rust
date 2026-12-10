#!/usr/bin/env bash
set -euo pipefail

rm -f /etc/sudoers.d/sentinel-ops /usr/local/sbin/sentinel-ops
echo "Removed /etc/sudoers.d/sentinel-ops and /usr/local/sbin/sentinel-ops."
echo "Note: /etc/jagaserver/ops-allowlist.json was left intact; remove manually if no longer needed."
