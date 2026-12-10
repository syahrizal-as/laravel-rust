#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
OPS_BIN="$ROOT_DIR/ops/ops/sentinel-ops"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

REPO_DIR="$TMP_DIR/demo-app"
mkdir -p "$REPO_DIR"
git -C "$REPO_DIR" init -q
git -C "$REPO_DIR" config user.email "test@example.com"
git -C "$REPO_DIR" config user.name "Test User"
echo "hello" > "$REPO_DIR/README.md"
git -C "$REPO_DIR" add README.md
git -C "$REPO_DIR" commit -q -m "initial commit"

ALLOWLIST="$TMP_DIR/ops-allowlist.json"
cat > "$ALLOWLIST" <<EOF
{
  "apps": [
    {
      "id": "demo-app",
      "path": "$REPO_DIR",
      "service_user": "$(id -un)",
      "git": {"remote_prefix": "git@github.com:example/", "branch": "main"},
      "ops": {
        "deploy": {"argv": ["/usr/local/bin/nonexistent-deploy-bin"], "runs_as": "root", "timeout_seconds": 600},
        "bad_root": {"argv": ["/tmp/evil.sh"], "runs_as": "root", "timeout_seconds": 60}
      }
    }
  ],
  "ops": {
    "status": ["git", "status", "--porcelain=v2", "--branch"],
    "log": ["git", "log", "--oneline", "-5"],
    "pull": ["git", "pull", "--ff-only"]
  },
  "read_only_ops": ["status", "log"],
  "timeout_seconds": 30
}
EOF

export JAGA_OPS_ALLOWLIST="$ALLOWLIST"
export JAGA_OPS_NO_SUDO=1

list_out="$(bash "$OPS_BIN" list)"
echo "$list_out" | grep -q '"demo-app"'
echo "$list_out" | grep -q '"read_only_ops":\["status","log"\]'
echo "PASS [sentinel-ops list]"

status_out="$(bash "$OPS_BIN" run demo-app status)"
echo "$status_out" | grep -q '"ok":true'
echo "$status_out" | grep -q '"exit_code":0'
echo "PASS [sentinel-ops run status]"

log_out="$(bash "$OPS_BIN" run demo-app log)"
echo "$log_out" | grep -q 'initial commit'
echo "PASS [sentinel-ops run log]"

rc=0
bash "$OPS_BIN" run unknown-app status >/dev/null || rc=$?
[[ "$rc" -ne 0 ]]
echo "PASS [sentinel-ops rejects unknown app]"

rc=0
bash "$OPS_BIN" run demo-app "status;id" >/dev/null || rc=$?
[[ "$rc" -eq 65 ]]
echo "PASS [sentinel-ops rejects invalid op chars with 65]"

echo "$list_out" | grep -q '"deploy":600'
echo "PASS [sentinel-ops list exposes per-op timeout]"

rc=0
deploy_out="$(bash "$OPS_BIN" run demo-app deploy)" || rc=$?
[[ "$rc" -ne 0 ]]
echo "$deploy_out" | grep -q 'Binary not found'
echo "PASS [sentinel-ops deploy reports missing binary cleanly]"

rc=0
bash "$OPS_BIN" run demo-app bad_root >/dev/null || rc=$?
[[ "$rc" -ne 0 ]]
echo "PASS [sentinel-ops rejects runs_as=root outside /usr/local/bin]"
