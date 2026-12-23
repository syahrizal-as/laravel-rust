#!/usr/bin/env bash
set -euo pipefail

# Runs the real rclone against a local alias remote inside a fresh temp folder,
# so nothing leaves this machine. The temp folder is left behind for inspection.
command -v rclone >/dev/null || { echo "rclone is required for this test" >&2; exit 1; }

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TRANSFER_BIN="$ROOT_DIR/ops/transfer/sentinel-transfer"
RCLONE_BIN="$(command -v rclone)"
TMP_DIR="$(mktemp -d)"
echo "Working in $TMP_DIR"

export JAGA_TRANSFER_ALLOWLIST="$TMP_DIR/allowlist.json"
export JAGA_TRANSFER_STATE_DIR="$TMP_DIR/state"

transfer() { python3 -I "$TRANSFER_BIN" "$@"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

# Each case gets its own source and destination folder.
use_case() {
    local rclone_bin="${2:-$RCLONE_BIN}"
    SRC="$TMP_DIR/$1/src"
    DST="$TMP_DIR/$1/dst"
    mkdir -p "$SRC/sub" "$DST"
    echo listed > "$SRC/sub/listed.txt"
    echo jan > "$SRC/jan31.txt"
    echo feb > "$SRC/feb01.txt"
    touch -d '2025-01-31 23:30' "$SRC/jan31.txt"
    touch -d '2025-02-01 00:30' "$SRC/feb01.txt"
    printf 'sub/listed.txt\n' > "$TMP_DIR/list.txt"
    printf '../outside.txt\n' > "$TMP_DIR/escape.txt"
    printf '[fake_drive]\ntype = alias\nremote = %s\n' "$DST" > "$TMP_DIR/rclone.conf"
    cat > "$JAGA_TRANSFER_ALLOWLIST" <<JSON
{
  "sources": [
    {"id": "docs", "path": "$SRC", "run_as": "$(id -un)", "remotes": ["drive"]},
    {"id": "root", "path": "/", "run_as": "$(id -un)"},
    {"id": "nouser", "path": "$SRC"}
  ],
  "remotes": [
    {"id": "drive", "target": "fake_drive:"},
    {"id": "other", "target": "fake_drive:other"},
    {"id": "local", "target": "$DST"}
  ],
  "file_lists": [
    {"id": "list", "path": "$TMP_DIR/list.txt"},
    {"id": "escape", "path": "$TMP_DIR/escape.txt"}
  ],
  "rclone_bin": "$rclone_bin",
  "rclone_config": "$TMP_DIR/rclone.conf"
}
JSON
}

wait_for() {
    local expected="$1" out=""
    for _ in $(seq 1 100); do
        out="$(transfer status)"
        [[ "$out" == *"\"status\":\"$expected\""* ]] && return 0
        sleep 0.1
    done
    fail "expected status $expected, got: $out"
}

# Always a dry-run, so a missing check could not move anything.
assert_rejected() {
    local expected="$1" out rc=0
    shift
    out="$(transfer start "$@" dry-run)" || rc=$?
    [[ "$rc" -eq 2 && "$out" == *"$expected"* ]] || fail "expected rejection '$expected' for '$*', got rc=$rc $out"
}

use_case dry_run
[[ "$(transfer status)" == '{"ok":true,"status":"idle"}' ]] || fail "expected idle before the first run"
[[ "$(transfer list)" == *'"id":"docs"'*'"id":"drive"'*'"id":"list"'* ]] || fail "list is incomplete"
echo "PASS [list and idle status]"

transfer start docs drive - - - dry-run >/dev/null
wait_for ok
[[ -f "$SRC/jan31.txt" && -z "$(ls -A "$DST")" ]] || fail "dry-run must not touch files"
echo "PASS [dry-run leaves files alone]"

use_case date_range
transfer start docs drive - 2025-01-01 2025-01-31 move >/dev/null
wait_for ok
[[ -f "$DST/jan31.txt" && ! -f "$SRC/jan31.txt" ]] || fail "last day of the range must be moved"
[[ -f "$SRC/feb01.txt" && -f "$SRC/sub/listed.txt" ]] || fail "files outside the range must stay"
echo "PASS [move honours an inclusive date range]"

use_case until_today
today="$(date +%F)"
transfer start docs drive - "$today" "$today" move >/dev/null
wait_for ok
[[ -f "$DST/sub/listed.txt" && -f "$SRC/jan31.txt" ]] || fail "a range of today must move today's files only"
echo "PASS [range ending today]"

use_case file_list
transfer start docs drive list - - move >/dev/null
wait_for ok
[[ -f "$DST/sub/listed.txt" && ! -f "$SRC/sub/listed.txt" && -f "$SRC/jan31.txt" ]] || fail "only listed files may move"
echo "PASS [move honours the file list]"

use_case rejected
assert_rejected "cannot be combined" docs drive list 2025-01-01 -
assert_rejected "'..'" docs drive escape - -
assert_rejected "Start date" docs drive - 2025-02-01 2025-01-01
assert_rejected "valid YYYY-MM-DD" docs drive - 2025-02-30 -
assert_rejected "not in allowlist" unknown drive - - -
assert_rejected "not allowed for source" docs other - - -
assert_rejected "invalid or missing" root drive - - -
assert_rejected "must look like" nouser local - - -
assert_rejected "no run_as" nouser drive - - -
echo "PASS [unsafe requests rejected]"

cat > "$TMP_DIR/slow-rclone" <<'SLOW'
#!/usr/bin/env bash
echo "slow transfer started"
exec sleep 30
SLOW
chmod +x "$TMP_DIR/slow-rclone"
use_case stop "$TMP_DIR/slow-rclone"

transfer start docs drive - - - dry-run >/dev/null
wait_for running
assert_rejected "still running" docs drive - - -
transfer stop >/dev/null
wait_for stopped
rc=0
transfer stop >/dev/null || rc=$?
[[ "$rc" -eq 2 ]] || fail "stop without a running transfer must be rejected"
echo "PASS [single run at a time, stop]"

# A reboot leaves state.json saying "running" while nothing holds the lock.
sed -i 's/"status": "stopped"/"status": "running"/' "$JAGA_TRANSFER_STATE_DIR/state.json"
wait_for interrupted
echo "PASS [run lost to a reboot is reported as interrupted]"

echo "All sentinel-transfer tests passed."
