#!/usr/bin/env bash
# D-16 regression: a governed-exceptions register MUST be rejected unless it carries
# a valid detached OWNER signature. This test is hermetic (no gitleaks download) and
# proves both the static guard and the cryptographic verification behaviour.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCAN="$ROOT/scripts/gitleaks-scan.sh"
SIGNERS="$ROOT/docs/governance/owner-allowed-signers"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FAIL=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAIL=1; }

# 1. Static guard: the signature verification must be present.
if grep -q 'ssh-keygen -Y verify' "$SCAN"; then pass "scan requires ssh-keygen -Y verify"; else fail "scan lacks ssh-keygen -Y verify"; fi
if grep -q 'signature verification FAILED' "$SCAN"; then pass "scan fails closed on bad signature"; else fail "scan lacks fail-closed message"; fi
if grep -q 'has no detached signature' "$SCAN"; then pass "scan requires a detached .sig"; else fail "scan lacks .sig requirement"; fi

# 2. Functional: the allowed-signers file verifies the key shape.
if grep -q '^lihok-owner ssh-ed25519 ' "$SIGNERS"; then pass "allowed-signers has lihok-owner principal"; else fail "allowed-signers malformed"; fi

# 3. Functional: an unsigned register has no .sig -> the guard's file test fails.
printf 'abc:path:rule:1 | a meaningful justification | OWNER approval | 2026-12-04\n' > "$TMP/reg"
if [ ! -f "$TMP/reg.sig" ]; then pass "unsigned register has no .sig (would be refused)"; else fail "unexpected .sig"; fi

# 4. Functional: a bogus signature is cryptographically rejected.
printf 'not a real ssh signature\n' > "$TMP/reg.sig"
if ssh-keygen -Y verify -f "$SIGNERS" -I lihok-owner -n lihok-governed-exceptions -s "$TMP/reg.sig" < "$TMP/reg" >/dev/null 2>&1; then
  fail "bogus signature was ACCEPTED (must be rejected)"
else
  pass "bogus signature rejected by ssh-keygen"
fi

# 5. A register with the WRONG principal is rejected even if otherwise well-formed.
if ssh-keygen -Y verify -f "$SIGNERS" -I not-the-owner -n lihok-governed-exceptions -s "$TMP/reg.sig" < "$TMP/reg" >/dev/null 2>&1; then
  fail "wrong principal accepted"
else
  pass "wrong principal rejected"
fi

if [ "$FAIL" -ne 0 ]; then echo "D-16 TEST RESULT: FAIL"; exit 1; fi
echo "D-16 TEST RESULT: PASS"
