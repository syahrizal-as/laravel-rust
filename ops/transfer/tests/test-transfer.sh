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

use_case managed
echo '{"source_roots": []}' > "$JAGA_TRANSFER_ALLOWLIST"
save() { printf '%s' "$2" | transfer "$1-save"; }
assert_not_saved() {
    local expected="$1" out rc=0
    out="$(save "$2" "$3")" || rc=$?
    [[ "$rc" -eq 2 && "$out" == *"$expected"* ]] || fail "expected '$expected' for $2 $3, got rc=$rc $out"
}
assert_not_saved "No source_roots" source "{\"path\": \"$SRC\"}"

run_as="$(id -un)"
[[ "$run_as" != root ]] || run_as=nobody
cat > "$JAGA_TRANSFER_ALLOWLIST" <<JSON
{"source_roots": [{"path": "$TMP_DIR/managed", "run_as": "$run_as"}], "rclone_bin": "$TMP_DIR/show-config"}
JSON
cat > "$TMP_DIR/show-config" <<'STUB'
#!/usr/bin/env bash
if [[ "$1" == about ]]; then echo '{"total": 100, "free": 40}'; exit 0; fi
while [[ $# -gt 0 ]]; do [[ "$1" == --config ]] && cat "$2" && echo "config at $2"; shift; done
STUB
chmod 755 "$TMP_DIR" "$TMP_DIR/show-config"

ln -s /etc "$SRC/link"
assert_not_saved "outside the allowed" source '{"path": "/etc"}'
assert_not_saved "outside the allowed" source "{\"path\": \"$SRC/../../state\"}"
assert_not_saved "outside the allowed" source "{\"path\": \"$SRC/link\"}"
assert_not_saved "not found" source "{\"path\": \"$SRC/missing\"}"
source_id="$(save source "{\"path\": \"$SRC/sub/\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')"
assert_not_saved "already listed" source "{\"path\": \"$SRC/sub\"}"
echo "PASS [folders are only accepted below source_roots]"

token='{\"access_token\": \"a\", \"refresh_token\": \"r1\"}'
assert_not_saved "refresh_token" remote '{"name": "gd", "client_id": "id", "client_secret": "s", "token": "{}"}'
assert_not_saved "client_id" remote "{\"name\": \"gd\", \"client_id\": \"a\\nb\", \"client_secret\": \"s\", \"token\": \"$token\"}"
assert_not_saved "Remote name" remote "{\"name\": \"g d\", \"client_id\": \"id\", \"client_secret\": \"s\", \"token\": \"$token\"}"
save remote "{\"name\": \"gd\", \"client_id\": \"id\", \"client_secret\": \"s3cret\", \"token\": \"$token\"}" >/dev/null
save remote '{"name": "gd", "folder": "/arsip/2025/"}' >/dev/null
listing="$(transfer list)"
[[ "$listing" == *'"target":"gd:arsip/2025"'* && "$listing" != *s3cret* && "$listing" != *refresh_token* ]] \
    || fail "list must show the remote without its secrets: $listing"
[[ "$(stat -c %a "$JAGA_TRANSFER_STATE_DIR/managed.json")" == 600 ]] || fail "managed.json must be private"
[[ "$(transfer remote-check gd)" == *'"free":40'* ]] || fail "remote-check must report the quota"
echo "PASS [Google Drive remote saved, updated and checked without exposing secrets]"

transfer start "$source_id" gd - - - dry-run >/dev/null
wait_for ok
out="$(transfer status)"
[[ "$out" == *"client_secret = s3cret"* && "$out" == *'refresh_token'* ]] || fail "rclone must receive the credentials: $out"
config="$(sed -E 's/.*config at ([^\\]+)\\n.*/\1/' <<<"$out")"
sleep 0.3
[[ "$config" == *rclone.conf && ! -e "$config" ]] || fail "the private rclone.conf must be removed: $config"
transfer source-delete "$source_id" >/dev/null
transfer remote-delete gd >/dev/null
[[ "$(transfer list)" == *'"sources":[],"remotes":[]'* ]] || fail "deleted entries must be gone"
echo "PASS [transfer with a managed remote, delete]"

echo "All sentinel-transfer tests passed."
