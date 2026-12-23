#!/usr/bin/env bash
set -euo pipefail

# Usage: install-target.sh [--allow-root <folder> --run-as <user>]
# --allow-root lets the JagaServer owner add any folder below <folder> from the web page.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ALLOWLIST_DEST="/etc/jagaserver/transfer-allowlist.json"
GATEWAY_DEST="/usr/local/sbin/sentinel-gateway"

allow_root=""
run_as=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --allow-root) allow_root="${2:-}"; shift 2 ;;
        --run-as) run_as="${2:-}"; shift 2 ;;
        *) echo "Unknown option: $1" >&2; exit 64 ;;
    esac
done

if [[ -n "$allow_root$run_as" ]]; then
    [[ "$allow_root" == /* && "$allow_root" != "/" && -d "$allow_root" ]] \
        || { echo "--allow-root must be an existing absolute folder other than /" >&2; exit 64; }
    [[ "$run_as" != "root" ]] && id "$run_as" >/dev/null 2>&1 \
        || { echo "--run-as must be an existing non-root user that owns the files" >&2; exit 64; }
fi

install -d -o root -g root -m 0755 /etc/jagaserver
install -d -o root -g root -m 0750 /var/lib/jagaserver/transfer
install -o root -g root -m 0755 "$SCRIPT_DIR/sentinel-transfer" /usr/local/sbin/sentinel-transfer

if [[ -f "$GATEWAY_DEST" ]]; then
    cp -p "$GATEWAY_DEST" "${GATEWAY_DEST}.pre-transfer.bak"
    install -o root -g root -m 0755 "$SCRIPT_DIR/../access/sentinel-gateway" "$GATEWAY_DEST"
    echo "Updated $GATEWAY_DEST (backup at ${GATEWAY_DEST}.pre-transfer.bak)"
else
    echo "WARNING: $GATEWAY_DEST not found; run ops/access/install-target.sh first."
fi

if [[ ! -f "$ALLOWLIST_DEST" ]]; then
    install -o root -g root -m 0600 /dev/null "$ALLOWLIST_DEST"
    echo '{"source_roots": [], "sources": [], "remotes": [], "file_lists": []}' >"$ALLOWLIST_DEST"
    echo "Created $ALLOWLIST_DEST"
fi

if [[ -n "$allow_root" ]]; then
    python3 -I - "$ALLOWLIST_DEST" "$allow_root" "$run_as" <<'PY'
import json
import sys

dest, path, run_as = sys.argv[1:]
with open(dest, encoding="utf-8") as f:
    cfg = json.load(f)
roots = [root for root in cfg.get("source_roots") or [] if root["path"] != path]
cfg["source_roots"] = roots + [{"path": path, "run_as": run_as}]
with open(dest, "w", encoding="utf-8") as f:
    json.dump(cfg, f, indent=4)
    f.write("\n")
PY
    echo "Folders below $allow_root can now be added from JagaServer (as user $run_as)"
fi

cat >/etc/sudoers.d/sentinel-transfer <<'EOF_SUDOERS'
sentinel_ro ALL=(root) NOPASSWD: /usr/local/sbin/sentinel-transfer *
EOF_SUDOERS
chmod 0440 /etc/sudoers.d/sentinel-transfer
visudo -cf /etc/sudoers.d/sentinel-transfer

command -v rclone >/dev/null || echo "WARNING: rclone is not installed on this host."
echo "sentinel-transfer installed."
