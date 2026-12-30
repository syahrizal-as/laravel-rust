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
# Reads a field from the JSON reply piped in: `transfer status | field run_id`.
field() { python3 -I -c 'import json,sys; v=json.load(sys.stdin); [v := v[int(k) if k.isdigit() else k] for k in sys.argv[1].split(".")]; print(v if not isinstance(v,(list,dict)) else json.dumps(v,sort_keys=True))' "$1"; }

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
    {"id": "nouser", "path": "$SRC"},
    {"id": "ghost", "path": "$SRC", "run_as": "jaga-no-such-user"}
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

reply="$(transfer start docs drive - - - dry-run)"
wait_for ok
[[ -f "$SRC/jan31.txt" && -z "$(ls -A "$DST")" ]] || fail "dry-run must not touch files"
echo "PASS [dry-run leaves files alone]"

paths="$(field files <<<"$reply" | python3 -I -c 'import json,sys; print(" ".join(sorted(f["path"] for f in json.load(sys.stdin))))')"
[[ "$paths" == "feb01.txt jan31.txt sub/listed.txt" ]] || fail "dry-run must list every file it would move: $paths"
[[ "$(field files.0.size <<<"$reply")" =~ ^[0-9]+$ && "$(field files.0.modtime <<<"$reply")" == 20* ]] \
    || fail "listed files need size and modtime: $reply"
[[ "$(transfer files "$(field run_id <<<"$reply")" 0 | field events)" == "[]" ]] || fail "a dry-run must never report a file as sent"
echo "PASS [dry-run lists files and reports none sent]"

use_case date_range
reply="$(transfer start docs drive - 2025-01-01 2025-01-31 move)"
wait_for ok
[[ -f "$DST/jan31.txt" && ! -f "$SRC/jan31.txt" ]] || fail "last day of the range must be moved"
[[ -f "$SRC/feb01.txt" && -f "$SRC/sub/listed.txt" ]] || fail "files outside the range must stay"
echo "PASS [move honours an inclusive date range]"

[[ "$(field files <<<"$reply")" == *'"path": "jan31.txt"'* && "$(field files <<<"$reply")" != *feb01* ]] \
    || fail "the snapshot must hold the files in range only: $reply"
log="$(transfer status | field log)"
[[ "$log" == *--files-from-raw* && "$log" != *--max-age* ]] || fail "the move must use the snapshot, not the dates: $log"
events="$(transfer files "$(field run_id <<<"$reply")" 0)"
[[ "$(field events <<<"$events")" == '[{"at": '*'"error": null, "path": "jan31.txt", "status": "sent"}]' ]] \
    || fail "the moved file must be reported sent: $events"
[[ "$(field next <<<"$events")" == 1 && "$(field more <<<"$events")" == False ]] || fail "next offset: $events"
[[ "$(transfer files "$(field run_id <<<"$reply")" 1 | field events)" == "[]" ]] || fail "offset must skip seen events"
echo "PASS [move is held to the listed snapshot and reports each file]"

use_case same_names
rm "$SRC/feb01.txt" "$SRC/jan31.txt"
echo top > "$SRC/listed.txt"
echo old > "$DST/listed.txt"
reply="$(transfer start docs drive - - - move)"
wait_for ok
sent="$(transfer files "$(field run_id <<<"$reply")" 0 | field events | python3 -I -c 'import json,sys; print(" ".join(sorted({e["path"] + "=" + e["status"] for e in json.load(sys.stdin)})))')"
[[ "$sent" == "listed.txt=sent sub/listed.txt=sent" ]] || fail "files are told apart by their path in the folder: $sent"
[[ "$(cat "$DST/listed.txt")" == top && -z "$(ls -A "$SRC/sub")" ]] || fail "both files must arrive"
echo "PASS [same file name in two folders, existing file replaced]"

if [[ "$(id -u)" != 0 ]]; then
    use_case unreadable
    # A crypt remote is another backend, so rclone copies and then deletes, as it does for Google Drive.
    printf '[fake_drive]\ntype = crypt\nremote = %s\npassword = %s\n' "$DST" "$(rclone obscure test)" > "$TMP_DIR/rclone.conf"
    chmod 000 "$SRC/jan31.txt"
    reply="$(transfer start docs drive - - - move)"
    wait_for failed
    chmod 644 "$SRC/jan31.txt"
    events="$(transfer files "$(field run_id <<<"$reply")" 0 | field events)"
    [[ "$events" == *'"path": "jan31.txt", "status": "failed"'* && "$events" == *'permission denied'* ]] \
        || fail "a file rclone cannot read must be reported failed with its error: $events"
    [[ "$events" == *'"path": "feb01.txt", "status": "sent"'* && -f "$SRC/jan31.txt" && ! -f "$SRC/feb01.txt" ]] \
        || fail "the rest must still be sent: $events"
    [[ "$(transfer status | field log)" == *"feb01.txt: Copied (new)"*"feb01.txt: Deleted"* ]] || fail "copy, then delete"
    echo "PASS [unreadable file reported failed, others copied and deleted]"
fi

expect_rc2() {
    local expected="$1" out rc=0
    shift
    out="$(transfer "$@")" || rc=$?
    [[ "$rc" -eq 2 && "$out" == *"$expected"* ]] || fail "expected rc 2 with '$expected' for '$*', got rc=$rc $out"
}

use_case permissions
access="$(transfer check-permissions docs)"
[[ "$(field writable <<<"$access")" == True && "$(field run_as <<<"$access")" == "$(id -un)" ]] \
    || fail "a folder the run_as user owns is writable: $access"
[[ "$access" != *reason* && -z "$(ls -A "$SRC" | grep jaga-write-check || true)" ]] \
    || fail "a writable folder needs no reason and the probe file must be gone: $access"
expect_rc2 "run_as user does not exist: jaga-no-such-user" check-permissions ghost
expect_rc2 "no run_as" check-permissions nouser
expect_rc2 "not in allowlist" check-permissions unknown
echo "PASS [check-permissions: writable folder, missing or unknown run_as]"

if [[ "$(id -u)" != 0 ]]; then
    chmod 555 "$SRC"
    access="$(transfer check-permissions docs)"
    [[ "$(field writable <<<"$access")" == False && "$(field blocked_path <<<"$access")" == "$SRC" ]] \
        || fail "a read-only source folder is not writable: $access"
    [[ "$(field fix <<<"$access")" == "chown -R $(id -un):$(id -gn) $SRC" && "$(field reason <<<"$access")" == *"not deleted"* ]] \
        || fail "the reply must say how to fix it: $access"
    expect_rc2 "not deleted after the move" start docs drive - - - move
    [[ -f "$SRC/jan31.txt" && -z "$(ls -A "$DST")" && "$(transfer status | field status)" != running ]] \
        || fail "a move into a folder it cannot delete from must not start"
    transfer start docs drive - - - dry-run >/dev/null
    wait_for ok
    echo "PASS [read-only source: move refused up front, dry-run still allowed]"

    chmod 755 "$SRC"
    chmod 555 "$SRC/sub"
    access="$(transfer check-permissions docs)"
    [[ "$(field writable <<<"$access")" == False && "$(field blocked_path <<<"$access")" == "$SRC/sub" ]] \
        || fail "a read-only subfolder holding files blocks the move too: $access"
    chmod 755 "$SRC/sub"
    [[ "$(transfer check-permissions docs | field writable)" == True ]] || fail "fixed folders are writable again"
    echo "PASS [read-only subfolder found, writable again once fixed]"
fi

# Eleven files whose names run against their age, one in a subfolder, so only modtime can order them.
use_aged_files() {
    use_case "$1"
    rm -rf "${SRC:?}"/*
    mkdir -p "$SRC/sub"
    for day in $(seq 1 11); do
        local name
        name="$(printf 'n%02d.txt' $((12 - day)))"
        [[ "$day" == 1 ]] && name="sub/$name"
        echo "$day" > "$SRC/$name"
        touch -d "2023-01-$(printf '%02d' "$day") 12:00" "$SRC/$name"
    done
}
remaining() { (cd "$SRC" && find . -type f | sed 's|^\./||' | sort | tr '\n' ' '); }

use_aged_files limit_batches
reply="$(transfer start docs drive - - - dry-run 5)"
wait_for ok
paths="$(field files <<<"$reply" | python3 -I -c 'import json,sys; print(" ".join(f["path"] for f in json.load(sys.stdin)))')"
[[ "$paths" == "sub/n11.txt n10.txt n09.txt n08.txt n07.txt" ]] || fail "a dry-run with a limit lists the 5 oldest: $paths"
[[ "$(remaining)" == "n01.txt n02.txt n03.txt n04.txt n05.txt n06.txt n07.txt n08.txt n09.txt n10.txt sub/n11.txt " ]] \
    || fail "the dry-run must not move anything: $(remaining)"
transfer start docs drive - - - move 5 >/dev/null
wait_for ok
[[ "$(remaining)" == "n01.txt n02.txt n03.txt n04.txt n05.txt n06.txt " ]] || fail "only the 5 oldest may move: $(remaining)"
transfer start docs drive - - - move 5 >/dev/null
wait_for ok
[[ "$(remaining)" == "n01.txt " ]] || fail "the second batch takes the next 5 oldest: $(remaining)"
[[ "$(cd "$DST" && find . -type f | wc -l | tr -d ' ')" == 10 ]] || fail "both batches must arrive"
echo "PASS [limit moves the oldest files first, batch after batch]"

use_aged_files limit_with_dates
transfer start docs drive - 2023-01-04 2023-01-10 move 3 >/dev/null
wait_for ok
[[ "$(remaining)" == "n01.txt n02.txt n03.txt n04.txt n05.txt n09.txt n10.txt sub/n11.txt " ]] \
    || fail "the limit takes the oldest of the files in the date range: $(remaining)"
echo "PASS [limit applies after the date range]"

for bad in 0 abc 1234567; do
    rc=0
    out="$(transfer start docs drive - - - dry-run "$bad")" || rc=$?
    [[ "$rc" -eq 2 && "$out" == *"Limit must be a whole number"* ]] || fail "limit '$bad' must be rejected: rc=$rc $out"
done
echo "PASS [invalid limits rejected]"

# What a preview reports, as "count bytes oldest-day newest-day".
summary() {
    transfer preview "$@" | python3 -I -c 'import json,sys; v=json.load(sys.stdin); print(v["file_count"], v["total_size_bytes"], *((v[k] or "none")[:10] for k in ("oldest_modtime", "newest_modtime")))'
}
# The files rclone itself says a dry-run leaves alone.
dry_run_skips() {
    transfer start docs drive "$@" >/dev/null
    wait_for ok
    transfer status | field log | grep -c 'Skipped move as --dry-run is set' || true
}

use_aged_files preview
state_before="$(ls -A "$JAGA_TRANSFER_STATE_DIR" && cat "$JAGA_TRANSFER_STATE_DIR/state.json")"
all_files="$(remaining)"
[[ "$(summary docs - -)" == "11 24 2023-01-01 2023-01-11" ]] || fail "preview of all files: $(summary docs - -)"
[[ "$(summary docs - - -)" == "$(summary docs - -)" ]] || fail "'-' means no limit"
[[ "$(summary docs - - 5)" == "5 10 2023-01-01 2023-01-05" ]] || fail "preview of the 5 oldest: $(summary docs - - 5)"
[[ "$(summary docs 2023-01-04 2023-01-10 3)" == "3 6 2023-01-04 2023-01-06" ]] || fail "preview with dates and a limit"
[[ "$(summary docs 2020-01-01 2020-01-31)" == "0 0 none none" ]] || fail "no match is an empty preview, not an error"
[[ "$(remaining)" == "$all_files" && -z "$(ls -A "$DST")" ]] || fail "a preview must not touch files"
[[ "$(ls -A "$JAGA_TRANSFER_STATE_DIR" && cat "$JAGA_TRANSFER_STATE_DIR/state.json")" == "$state_before" ]] \
    || fail "a preview is not a run and must leave no state"
echo "PASS [preview: count, size and age of the picked files, nothing touched]"

[[ "$(dry_run_skips - - - dry-run)" == 11 && "$(dry_run_skips - - - dry-run 5)" == 5 \
    && "$(dry_run_skips - 2023-01-04 2023-01-10 dry-run)" == "$(summary docs 2023-01-04 2023-01-10 | cut -d' ' -f1)" ]] \
    || fail "a dry-run must skip exactly the files the preview counted"
printf x > "$SRC/"$'line\nbreak.txt'
[[ "$(summary docs - - | cut -d' ' -f1)" == "$(dry_run_skips - - - dry-run)" ]] \
    || fail "a file no run can move must not be counted"
expect_rc2 "Start date" preview docs 2025-02-01 2025-01-01
expect_rc2 "Limit must be" preview docs - - 0
expect_rc2 "not in allowlist" preview unknown - -
expect_rc2 "no run_as" preview nouser - -
echo "PASS [preview matches the dry-run, invalid requests rejected]"

use_case event_paging
rc=0
transfer files "$(field run_id <<<"$reply")" -1 >/dev/null || rc=$?
[[ "$rc" -eq 2 ]] || fail "a negative offset must be rejected"
[[ "$(transfer files nosuchrun 0)" == '{"ok":true,"events":[],"next":0,"more":false}' ]] || fail "unknown run has no events"
mkdir -p "$JAGA_TRANSFER_STATE_DIR"
python3 -I -c 'import json; print("".join(json.dumps({"path": f"f{i}", "status": "sent"}) + "\n" for i in range(2001)), end="")' \
    > "$JAGA_TRANSFER_STATE_DIR/paged.events.jsonl"
printf '{"path": "half' >> "$JAGA_TRANSFER_STATE_DIR/paged.events.jsonl"
first="$(transfer files paged 0)"
[[ "$(field next <<<"$first")" == 2000 && "$(field more <<<"$first")" == True ]] || fail "events come a page at a time"
rest="$(transfer files paged 2000)"
[[ "$(field next <<<"$rest")" == 2001 && "$(field more <<<"$rest")" == False ]] || fail "a half-written line must wait: $rest"
echo "PASS [events are paged and a half-written line is not read]"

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
[[ "$1" == lsjson ]] && { echo '[]'; exit 0; }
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
if [[ "$1" == lsjson ]]; then echo '[]'; exit 0; fi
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
