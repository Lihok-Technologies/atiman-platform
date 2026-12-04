#!/usr/bin/env bash
# D-16 / R3 signature-qualification using ISOLATED SYNTHETIC keys.
#
# Proves the cryptographic foundation of the fix:
#   (a) a valid detached signature verifies;
#   (b) a register modified AFTER signing is rejected;
#   (c) a signature made by a DIFFERENT key is rejected;
#   (d) a wrong principal is rejected;
#   (e) a missing trust anchor is rejected;
# and a static check that the scanner anchors the trust to origin/main (base),
# not the candidate tree.
#
# It NEVER touches the OWNER's private key and fabricates no signature.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCAN="$ROOT/scripts/gitleaks-scan.sh"
NS="lihok-governed-exceptions"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FAIL=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAIL=1; }

ssh-keygen -q -t ed25519 -N '' -C 'synthetic-owner' -f "$TMP/owner_key" >/dev/null 2>&1
ssh-keygen -q -t ed25519 -N '' -C 'synthetic-attacker' -f "$TMP/attacker_key" >/dev/null 2>&1
printf 'test-owner %s\n' "$(cat "$TMP/owner_key.pub")" > "$TMP/allowed_signers"

printf 'abc123:src/app.js:generic-api-key:10 | a meaningful justification here | OWNER approval 2026-12-04 | 2026-12-04\n' > "$TMP/reg"
ssh-keygen -Y sign -f "$TMP/owner_key" -n "$NS" "$TMP/reg" >/dev/null 2>&1
[ -f "$TMP/reg.sig" ] && pass "synthetic detached signature produced" || fail "no signature produced"

verify() { ssh-keygen -Y verify -f "$3" -I "$4" -n "$NS" -s "$1" < "$2" >/dev/null 2>&1; }

verify "$TMP/reg.sig" "$TMP/reg" "$TMP/allowed_signers" test-owner \
  && pass "valid signature verifies" || fail "valid signature rejected"

cp "$TMP/reg" "$TMP/reg_mod"
printf 'injected-after-signing\n' >> "$TMP/reg_mod"
verify "$TMP/reg.sig" "$TMP/reg_mod" "$TMP/allowed_signers" test-owner \
  && fail "register modified after signing was accepted" || pass "register modified after signing rejected"

rm -f "$TMP/reg.sig"
ssh-keygen -Y sign -f "$TMP/attacker_key" -n "$NS" "$TMP/reg" >/dev/null 2>&1
[ -f "$TMP/reg.sig" ] && pass "attacker signature produced" || fail "attacker signature not produced"
verify "$TMP/reg.sig" "$TMP/reg" "$TMP/allowed_signers" test-owner \
  && fail "wrong-key signature accepted" || pass "wrong-key signature rejected"
ssh-keygen -Y sign -f "$TMP/owner_key" -n "$NS" "$TMP/reg" >/dev/null 2>&1 || true

verify "$TMP/reg.sig" "$TMP/reg" "$TMP/allowed_signers" not-the-owner \
  && fail "wrong principal accepted" || pass "wrong principal rejected"

verify "$TMP/reg.sig" "$TMP/reg" "$TMP/missing_signers" test-owner \
  && fail "missing trust anchor accepted" || pass "missing trust anchor rejected"

# Static: the scanner must anchor the trust to origin/main, not the candidate tree.
grep -q 'origin/main:docs/governance/owner-allowed-signers' "$SCAN" \
  && pass "scanner anchors trust to origin/main (base)" || fail "scanner does not anchor to base"
grep -qiE 'candidate tree|neither a\s+candidate' "$SCAN" \
  && pass "scanner documents the candidate-tree exclusion" || fail "scanner lacks the candidate-tree note"

if [ "$FAIL" -ne 0 ]; then echo "D-16/R3 QUALIFICATION: FAIL"; exit 1; fi
echo "D-16/R3 QUALIFICATION: PASS"
