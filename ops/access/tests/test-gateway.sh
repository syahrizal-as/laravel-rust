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
if [[ "$target" != "/usr/local/sbin/sentinel-access" ]]; then
    echo "unexpected target: $target" >&2
    exit 99
fi
printf '%s\n' "$*" >> "$GATEWAY_TEST_LOG"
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
assert_last_call "list-all"
echo "PASS [access list-all]"

# 2. access revoke-rule 42 3306 125.162.164.198
run_gw "access revoke-rule 42 3306 125.162.164.198" >/dev/null
assert_last_call "revoke-rule 42 3306 125.162.164.198"
echo "PASS [access revoke-rule]"

# 3. access revoke-all 3306
run_gw "access revoke-all 3306" >/dev/null
assert_last_call "revoke-all 3306"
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
assert_last_call "list"
echo "PASS [access list]"

# 6. Unknown command still rejected
assert_fail_65_no_call "rm -rf /"
assert_fail_65_no_call "access reset"
echo "PASS [unknown commands rejected]"

echo "All sentinel-gateway tests passed (6/6)."
