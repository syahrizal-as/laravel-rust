#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
GATEWAY="$ROOT_DIR/ops/access/sentinel-gateway"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

BIN_DIR="$TMP_DIR/bin"
LOG_FILE="$TMP_DIR/calls.log"
mkdir -p "$BIN_DIR"
: > "$LOG_FILE"

cat > "$BIN_DIR/sudo" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
# Expect: -n /usr/local/sbin/sentinel-access <args...>
if [[ "${1:-}" == "-n" ]]; then
    shift
fi
target="${1:-}"
shift || true
if [[ "$target" != "/usr/local/sbin/sentinel-access" && "$target" != "/usr/local/sbin/sentinel-ops" && "$target" != "/usr/local/sbin/sentinel-transfer" ]]; then
    echo "unexpected target: $target" >&2
    exit 99
fi
printf '%s:%s\n' "$(basename "$target")" "$*" >> "$GATEWAY_TEST_LOG"
echo '{"ok":true}'
EOF
chmod +x "$BIN_DIR/sudo"

export PATH="$BIN_DIR:$PATH"
export GATEWAY_TEST_LOG="$LOG_FILE"

run_gw() {
    local orig="$1"
    SSH_ORIGINAL_COMMAND="$orig" bash "$GATEWAY"
}

assert_last_call() {
    local expected="$1"
    local actual
    actual="$(tail -n 1 "$LOG_FILE")"
    if [[ "$actual" != "$expected" ]]; then
        echo "FAIL: expected helper call '$expected', got '$actual'" >&2
        exit 1
    fi
}

assert_fail_65_no_call() {
    local orig="$1"
    local before_lines after_lines rc=0 out=""
    before_lines="$(wc -l < "$LOG_FILE" | tr -d ' ')"
    out="$(SSH_ORIGINAL_COMMAND="$orig" bash "$GATEWAY")" || rc=$?
    after_lines="$(wc -l < "$LOG_FILE" | tr -d ' ')"
    if [[ "$rc" -ne 65 ]]; then
        echo "FAIL: expected exit 65 for '$orig', got $rc" >&2
        exit 1
    fi
    if [[ "$before_lines" != "$after_lines" ]]; then
        echo "FAIL: helper should not be called for '$orig'" >&2
        exit 1
    fi
    if [[ "$out" != *'"ok":false'* ]]; then
        echo "FAIL: expected JSON error for '$orig', got '$out'" >&2
        exit 1
    fi
}

# 1. access list-all
run_gw "access list-all" >/dev/null
assert_last_call "sentinel-access:list-all"
echo "PASS [access list-all]"

# 2. access revoke-rule 42 3306 125.162.164.198
run_gw "access revoke-rule 42 3306 125.162.164.198" >/dev/null
assert_last_call "sentinel-access:revoke-rule 42 3306 125.162.164.198"
echo "PASS [access revoke-rule]"

# 3. access revoke-all 3306
run_gw "access revoke-all 3306" >/dev/null
assert_last_call "sentinel-access:revoke-all 3306"
echo "PASS [access revoke-all]"

# 4. Missing/extra/invalid arguments rejected with exit 65 and no helper call
assert_fail_65_no_call "access revoke-rule 42 3306"
assert_fail_65_no_call "access revoke-rule abc 3306 125.162.164.198"
assert_fail_65_no_call "access revoke-rule 42 3306 125.162.164.198 extra"
assert_fail_65_no_call "access revoke-all "
assert_fail_65_no_call "access revoke-all 3306 extra"
echo "PASS [invalid args rejected with 65]"

# 5. access list still works
run_gw "access list" >/dev/null
assert_last_call "sentinel-access:list"
echo "PASS [access list]"

# 6. Unknown command still rejected
assert_fail_65_no_call "rm -rf /"
echo "PASS [unknown command rejected]"

# 7. ops list and ops run
run_gw "ops list" >/dev/null
assert_last_call "sentinel-ops:list"
echo "PASS [ops list]"

run_gw "ops run syahrizaldev-jagaserver status" >/dev/null
assert_last_call "sentinel-ops:run syahrizaldev-jagaserver status"
echo "PASS [ops run]"

# 8. ops injection / extra args rejected with exit 65
assert_fail_65_no_call "ops run x status; rm -rf /"
assert_fail_65_no_call "ops run x pull extra"
assert_fail_65_no_call "ops run x"
assert_fail_65_no_call "ops run ../bad status"
echo "PASS [ops invalid args rejected with 65]"
assert_fail_65_no_call "access reset"
echo "PASS [unknown commands rejected]"

# 9. transfer commands
for action in list status stop source-save remote-save "source-delete panen" "remote-delete gdrive" "remote-check gdrive" "check-permissions panen"; do
    run_gw "transfer $action" >/dev/null
    assert_last_call "sentinel-transfer:$action"
done
run_gw "transfer start panen gdrive_panen - 2025-01-01 2025-01-31 dry-run" >/dev/null
assert_last_call "sentinel-transfer:start panen gdrive_panen - 2025-01-01 2025-01-31 dry-run"
run_gw "transfer start panen gdrive_panen - - 2023-12-31 move 500" >/dev/null
assert_last_call "sentinel-transfer:start panen gdrive_panen - - 2023-12-31 move 500"
run_gw "transfer start panen gdrive_panen - - - move -" >/dev/null
assert_last_call "sentinel-transfer:start panen gdrive_panen - - - move -"
run_gw "transfer preview panen - 2023-12-31 500" >/dev/null
assert_last_call "sentinel-transfer:preview panen - 2023-12-31 500"
run_gw "transfer preview panen - -" >/dev/null
assert_last_call "sentinel-transfer:preview panen - -"
run_gw "transfer files 20250101T000000000000Z 2000" >/dev/null
assert_last_call "sentinel-transfer:files 20250101T000000000000Z 2000"
echo "PASS [transfer commands]"

assert_fail_65_no_call "transfer start panen gdrive_panen - - - sync"
assert_fail_65_no_call "transfer start panen gdrive_panen - - move"
assert_fail_65_no_call "transfer start /etc gdrive_panen - - - move"
assert_fail_65_no_call "transfer start panen gdrive_panen - - - move extra"
assert_fail_65_no_call "transfer start panen gdrive_panen - - - move 0"
assert_fail_65_no_call "transfer start panen gdrive_panen - - - move 1234567"
assert_fail_65_no_call "transfer start panen gdrive_panen - - - move 5;id"
assert_fail_65_no_call "transfer start panen gdrive_panen - - - move 5 extra"
assert_fail_65_no_call "transfer preview panen -"
assert_fail_65_no_call "transfer preview ../etc - -"
assert_fail_65_no_call "transfer preview panen - - 0"
assert_fail_65_no_call "transfer preview panen - - 5;id"
assert_fail_65_no_call "transfer preview panen - - 5 extra"
assert_fail_65_no_call "transfer stop now"
assert_fail_65_no_call "transfer remote-save extra"
assert_fail_65_no_call "transfer remote-delete ../etc"
assert_fail_65_no_call "transfer remote-check gdrive extra"
assert_fail_65_no_call "transfer files 20250101T000000000000Z"
assert_fail_65_no_call "transfer files 20250101T000000000000Z -1"
assert_fail_65_no_call "transfer files ../state 0"
assert_fail_65_no_call "transfer files 20250101T000000000000Z 0 extra"
echo "PASS [transfer invalid args rejected with 65]"


# 10. read-only explorer terminal (runs directly, no sudo helper involved)
assert_shell_allowed() {
    local orig="$1" rc=0
    SSH_ORIGINAL_COMMAND="$orig" bash "$GATEWAY" >/dev/null 2>&1 || rc=$?
    if [[ "$rc" -eq 65 ]]; then
        echo "FAIL: read-only command wrongly rejected: '$orig'" >&2
        exit 1
    fi
}

for orig in \
    "df -h" \
    "cd '/tmp' && pwd -P" \
    "cd '/tmp' && cd '..' && pwd -P" \
    "cd '/tmp' && ls -la" \
    "cd '/tmp' && ls -lh '/tmp'" \
    "cd '/tmp' && du -sh '.'" \
    "cd '/tmp' && stat '/tmp'" \
    "cd '/tmp' && head -n 50 '/etc/hostname'" \
    "cd '/tmp' && tail -n 50 '/etc/hostname'" \
    "cd '/tmp' && ls -l -a -h '.'"; do
    assert_shell_allowed "$orig"
done
echo "PASS [read-only explorer commands allowed]"

for orig in \
    "rm -rf /" \
    "cat /etc/passwd" \
    "cd '/tmp' && ls -la; id" \
    "cd '/tmp' && ls -la | nc 1.2.3.4 80" \
    "cd '/tmp' && cat /etc/shadow" \
    "cd '/tmp' && ls -la && id" \
    "cd '/tmp' && head -n 500 '/etc/passwd'" \
    "cd '/tmp' && bash -i" \
    "cd '/tmp' && ls -la --color=always"; do
    assert_fail_65_no_call "$orig"
done
echo "PASS [explorer escapes rejected with 65]"

echo "All sentinel-gateway tests passed."
