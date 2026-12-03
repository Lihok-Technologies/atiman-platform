#!/usr/bin/env bash
#
# Atiman Platform — regression suite for the SECRET-SCAN SCOPE change (CI-RECOVERY-01, F1).
#
#   bash scripts/test-scan-scope.sh
#
# WHY THIS SUITE EXISTS
# ---------------------
# CI-RECOVERY-01 changed the historical scope of BOTH secret scanners from
# "every ref in the repository" (`--all`) to "the history reachable from the ref
# under test" (`HEAD`), keeping `--all-refs` available for a scheduled audit.
#
# That change is only legitimate if it does NOT weaken detection. This suite is
# the proof, and it is written to be able to FAIL the change:
#
#   S3 is the load-bearing case. A credential committed and then DELETED again on
#   the current ref — precisely the secret a shallow clone cannot see and the one
#   that still works — MUST still fail. If S3 ever passes a clean scan, the scope
#   change has become a bypass and this suite fails.
#
#   S4/S5 together prove the change is a SCOPE correction, not a suppression: the
#   same unrelated-branch credential that no longer gates the current ref IS still
#   found by `--all-refs`. Nothing was deleted from the repository's ability to
#   see it; only the ref that owns the gate changed.
#
# Every fixture is created in a temporary directory. Synthetic credentials are
# assembled at runtime from a random seed so this file contains no matchable
# literal, and every case asserts the value never reaches the output.
#
# Usage:  bash scripts/test-scan-scope.sh
# Exit:   0 all cases behaved as expected · 1 a case regressed · 2 harness error
#
# Requires: git, bash, grep. The gitleaks cases (G*) additionally need network
# access for the pinned, digest-verified release; without it they report SKIP,
# never PASS.

set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SCAN="$HERE/scan-secrets.sh"
GLSCAN="$HERE/gitleaks-scan.sh"

PASS=0; FAIL=0; SKIP=0
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

say(){ printf '%s\n' "$*"; }
hdr(){ say ""; say "=============================================================="; say "$*"; say "=============================================================="; }
ok(){   say "  [PASS] $1"; PASS=$((PASS+1)); }
no(){   say "  [FAIL] $1"; [ -n "${2:-}" ] && say "         $2"; FAIL=$((FAIL+1)); }
skip(){ say "  [SKIP] $1"; [ -n "${2:-}" ] && say "         $2"; SKIP=$((SKIP+1)); }

expect_rc(){ # name expected actual
  if [ "$2" = "$3" ]; then ok "$1 (exit $2)"; else no "$1" "expected exit $2, got $3"; fi
}

# Deterministic-enough, high-entropy, NON-FUNCTIONAL token assembled at runtime.
# 36 hex chars matches the ghp_ family the format scanner looks for, and is high
# entropy so the gitleaks stage is exercised rather than trivially ignored.
gen_secret(){
  local hex
  hex="$(python3 -c 'import secrets;print(secrets.token_hex(18))' 2>/dev/null)" \
    || hex="$(openssl rand -hex 18 2>/dev/null)" \
    || hex=""
  [ -n "$hex" ] || { say "harness error: cannot generate a random value"; exit 2; }
  printf 'ghp_%s' "$hex"
}

g(){ git -C "$1" -c user.email=t@example.test -c user.name=test "${@:2}"; }

# ---------------------------------------------------------------------------
hdr "S0. PRECONDITIONS"
# ---------------------------------------------------------------------------
for t in git bash grep python3 mktemp; do
  command -v "$t" >/dev/null 2>&1 && ok "tool available: $t" || { no "missing tool: $t"; }
done
[ -f "$SCAN" ]   && ok "control exists: scripts/scan-secrets.sh"   || { no "scan-secrets.sh missing"; exit 1; }
[ -f "$GLSCAN" ] && ok "control exists: scripts/gitleaks-scan.sh"  || { no "gitleaks-scan.sh missing"; exit 1; }

# ---------------------------------------------------------------------------
hdr "S1. A CLEAN REPOSITORY STILL PASSES (unchanged)"
# ---------------------------------------------------------------------------
CLEAN="$WORK/clean"; mkdir -p "$CLEAN"
g "$CLEAN" init -q -b main
printf 'hello\nconst x = 1\n' > "$CLEAN/README.md"
g "$CLEAN" add -A
g "$CLEAN" commit -qm "clean baseline"
out="$(bash "$SCAN" "$CLEAN" 2>&1)"; rc=$?
expect_rc "S1.1 clean repository passes" 0 "$rc"
printf '%s' "$out" | grep -q 'RESULT: PASS' && ok "S1.2 reports PASS explicitly" || no "S1.2 no PASS reported"
printf '%s' "$out" | grep -q 'scope: HEAD' && ok "S1.3 the scope used is stated in the output" || no "S1.3 scope not stated"

# ---------------------------------------------------------------------------
hdr "S2. A SECRET IN THE CURRENT TREE STILL FAILS (unchanged)"
# ---------------------------------------------------------------------------
TREE="$WORK/tree"; mkdir -p "$TREE"
g "$TREE" init -q -b main
printf 'clean\n' > "$TREE/README.md"
g "$TREE" add -A; g "$TREE" commit -qm "base"
SECRET="$(gen_secret)"
printf 'const token = "%s"\n' "$SECRET" > "$TREE/config.js"
g "$TREE" add -A; g "$TREE" commit -qm "add token"
out="$(bash "$SCAN" "$TREE" 2>&1)"; rc=$?
expect_rc "S2.1 tree credential fails" 1 "$rc"
printf '%s' "$out" | grep -q 'committed tree' && ok "S2.2 the failure is attributed to the tree pass" || no "S2.2 wrong pass attributed"
case "$out" in *"$SECRET"*) no "S2.3 the credential value was ECHOED into output" ;; *) ok "S2.3 the credential value is NOT echoed" ;; esac

# ---------------------------------------------------------------------------
hdr "S3. ANTI-WEAKENING: a DELETED credential in the CURRENT ref's own history STILL FAILS"
say "  (this is the case that makes the scope change legitimate; it must never pass)"
# ---------------------------------------------------------------------------
HIST="$WORK/hist"; mkdir -p "$HIST"
g "$HIST" init -q -b main
printf 'clean\n' > "$HIST/README.md"
g "$HIST" add -A; g "$HIST" commit -qm "base"
SECRET_H="$(gen_secret)"
printf 'API=%s\n' "$SECRET_H" > "$HIST/.env.bak"
g "$HIST" add -A; g "$HIST" commit -qm "introduce credential"
rm -f "$HIST/.env.bak"
printf 'nothing here\n' > "$HIST/NOTES.md"
g "$HIST" add -A; g "$HIST" commit -qm "remove credential again"
out="$(bash "$SCAN" "$HIST" 2>&1)"; rc=$?
expect_rc "S3.1 removed-but-committed credential on the current ref fails" 1 "$rc"
printf '%s' "$out" | grep -q 'git history' && ok "S3.2 the failure is attributed to the history pass" || no "S3.2 wrong pass attributed"
case "$out" in *"$SECRET_H"*) no "S3.3 the credential value was ECHOED" ;; *) ok "S3.3 the credential value is NOT echoed" ;; esac
say "  -> detection is NOT weakened: the current ref's own history is fully scanned"

# ---------------------------------------------------------------------------
hdr "S4. SCOPE CORRECTION: an UNRELATED branch's credential does NOT gate the current ref"
# ---------------------------------------------------------------------------
SCOPE="$WORK/scope"; mkdir -p "$SCOPE"
g "$SCOPE" init -q -b main
printf 'clean\n' > "$SCOPE/README.md"
g "$SCOPE" add -A; g "$SCOPE" commit -qm "base"
SECRET_O="$(gen_secret)"
g "$SCOPE" checkout -q -b feature/stale
printf 'KEY=%s\n' "$SECRET_O" > "$SCOPE/legacy.env"
g "$SCOPE" add -A; g "$SCOPE" commit -qm "stale branch credential"
g "$SCOPE" checkout -q main
out="$(bash "$SCAN" "$SCOPE" 2>&1)"; rc=$?
expect_rc "S4.1 main is NOT failed by an unrelated unmerged branch" 0 "$rc"
printf '%s' "$out" | grep -q 'RESULT: PASS' && ok "S4.2 main reports PASS" || no "S4.2 main did not pass"

# ---------------------------------------------------------------------------
hdr "S5. AUDIT COVERAGE RETAINED: --all-refs still finds the unrelated-branch credential"
# ---------------------------------------------------------------------------
out="$(bash "$SCAN" "$SCOPE" --all-refs 2>&1)"; rc=$?
expect_rc "S5.1 --all-refs finds it" 1 "$rc"
printf '%s' "$out" | grep -q 'scope: --all' && ok "S5.2 the audit scope is stated" || no "S5.2 scope not stated"
case "$out" in *"$SECRET_O"*) no "S5.3 the credential value was ECHOED" ;; *) ok "S5.3 the credential value is NOT echoed" ;; esac
say "  -> nothing was suppressed: the finding is still discoverable by audit, not deleted"

# ---------------------------------------------------------------------------
hdr "S6. FAIL-CLOSED: an unresolvable scope is not a clean scan"
# ---------------------------------------------------------------------------
out="$(bash "$SCAN" "$SCOPE" --ref refs/heads/does-not-exist 2>&1)"; rc=$?
expect_rc "S6.1 an unresolvable --ref exits 2" 2 "$rc"
printf '%s' "$out" | grep -qi 'FAILING CLOSED' && ok "S6.2 it says FAILING CLOSED" || no "S6.2 no fail-closed message"
out="$(bash "$SCAN" "$SCOPE" --ref 2>&1)"; rc=$?
expect_rc "S6.3 a missing --ref argument exits 2" 2 "$rc"

# ---------------------------------------------------------------------------
hdr "S7. FAIL-CLOSED: an unknown option is rejected, not ignored"
# ---------------------------------------------------------------------------
out="$(bash "$SCAN" "$SCOPE" --not-an-option 2>&1)"; rc=$?
expect_rc "S7.1 unknown option exits 2" 2 "$rc"

# ---------------------------------------------------------------------------
hdr "S8. FAIL-CLOSED: shallow history still refuses to report clean (unchanged)"
# ---------------------------------------------------------------------------
SHAL="$WORK/shallow"
git clone -q --depth 1 "file://$HIST" "$SHAL" 2>/dev/null
if [ -d "$SHAL/.git" ]; then
  out="$(bash "$SCAN" "$SHAL" 2>&1)"; rc=$?
  expect_rc "S8.1 shallow clone exits 2" 2 "$rc"
  printf '%s' "$out" | grep -qi 'shallow' && ok "S8.2 it names the shallow problem" || no "S8.2 shallow reason not stated"
else
  skip "S8 shallow-clone fixture could not be created"
fi

# ---------------------------------------------------------------------------
hdr "S9. GITLEAKS STAGE — same scope semantics"
# ---------------------------------------------------------------------------
# Network is required for the pinned, digest-verified release. No network => SKIP.
if [ "${LI_CI_RECOVERY_OFFLINE:-0}" = "1" ]; then
  skip "S9.1 gitleaks scope parity" "LI_CI_RECOVERY_OFFLINE=1"
elif ! command -v curl >/dev/null 2>&1; then
  skip "S9.1 gitleaks scope parity" "curl unavailable"
else
  out="$(bash "$GLSCAN" "$SCOPE" 2>&1)"; rc=$?
  if printf '%s' "$out" | grep -q 'could not download'; then
    skip "S9.1 gitleaks scope parity" "pinned release unreachable"
  else
    expect_rc "S9.1 gitleaks on the current ref does NOT gate on the unrelated branch" 0 "$rc"
    out="$(bash "$GLSCAN" "$SCOPE" --all-refs 2>&1)"; rc=$?
    expect_rc "S9.2 gitleaks --all-refs still finds the unrelated-branch credential" 1 "$rc"
    case "$out" in *"$SECRET_O"*) no "S9.3 gitleaks echoed the credential" ;; *) ok "S9.3 gitleaks output stays redacted" ;; esac
  fi
fi

# ---------------------------------------------------------------------------
hdr "S10. GITLEAKS FAIL-CLOSED PRECONDITIONS (verification finding F2)"
say "  (gitleaks exits 0 when its own git invocation fails; the wrapper must not"
say "   turn that into a clean scan. These run BEFORE the download, so no network.)"
# ---------------------------------------------------------------------------
NONGIT="$WORK/notgit"; mkdir -p "$NONGIT"
bash "$GLSCAN" "$NONGIT" >/dev/null 2>&1; expect_rc "S10.1 a non-git directory exits 2" 2 "$?"

bash "$GLSCAN" "$SCOPE" --ref refs/heads/nope >/dev/null 2>&1; expect_rc "S10.2 an unresolvable ref exits 2" 2 "$?"

bash "$GLSCAN" "$SCOPE" --ref "" >/dev/null 2>&1; expect_rc "S10.3 an empty ref exits 2" 2 "$?"

BLOB="$(git -C "$SCOPE" rev-parse HEAD:README.md 2>/dev/null)"
if [ -n "$BLOB" ]; then
  bash "$GLSCAN" "$SCOPE" --ref "$BLOB" >/dev/null 2>&1; expect_rc "S10.4 a BLOB ref exits 2" 2 "$?"
else
  skip "S10.4 blob-ref case" "could not resolve a blob"
fi

bash "$GLSCAN" "$SCOPE" --ref --all >/dev/null 2>&1; expect_rc "S10.5 '--ref --all' is rejected as option-like, not silently accepted" 2 "$?"

EMPTY="$WORK/empty"; mkdir -p "$EMPTY"; git -C "$EMPTY" init -q -b main
bash "$GLSCAN" "$EMPTY" >/dev/null 2>&1; expect_rc "S10.6 a repository with no commits exits 2" 2 "$?"

if [ -d "$SHAL/.git" ]; then
  bash "$GLSCAN" "$SHAL" >/dev/null 2>&1; expect_rc "S10.7 a shallow clone exits 2" 2 "$?"
else
  skip "S10.7 shallow-clone case" "fixture unavailable"
fi

# ---------------------------------------------------------------------------
hdr "S11. B1 — REPOSITORY-CONTROLLED SUPPRESSION IS REFUSED"
say "  (a committed .gitleaksignore or .gitleaks.toml could silence the gate and the"
say "   wrapper still printed PASS; reproduced in FINAL-ASSURANCE finding D2)"
# ---------------------------------------------------------------------------
mk_secret_repo(){ # dir, then optional extra setup inside
  local d="$1"; rm -rf "$d"; git init -q -b main "$d"
  ( cd "$d"
    printf 'x\n' > README.md
    git -c user.email=t@t -c user.name=t add -A; git -c user.email=t@t -c user.name=t commit -qm base
    python3 -c "import secrets;print('t: ghp_'+secrets.token_hex(18))" > app.js
    git -c user.email=t@t -c user.name=t add -A; git -c user.email=t@t -c user.name=t commit -qm leak )
}

B1A="$WORK/b1-ignore"; mk_secret_repo "$B1A"
( cd "$B1A"
  h=$(git rev-parse HEAD); printf '%s:app.js:github-pat:1\n' "$h" > .gitleaksignore
  git -c user.email=t@t -c user.name=t add -A; git -c user.email=t@t -c user.name=t commit -qm ignore >/dev/null )
out="$(bash "$GLSCAN" "$B1A" 2>&1)"; rc=$?
expect_rc "S11.1 a committed .gitleaksignore exits 2 (refused, not honoured)" 2 "$rc"
printf '%s' "$out" | grep -q 'RESULT: PASS' && no "S11.2 it still reported PASS" || ok "S11.2 it never reported PASS"

B1B="$WORK/b1-toml"; mk_secret_repo "$B1B"
printf '[allowlist]\npaths = [".*"]\n' > "$B1B/.gitleaks.toml"
g "$B1B" add -A; g "$B1B" commit -qm cfg >/dev/null
out="$(bash "$GLSCAN" "$B1B" 2>&1)"; rc=$?
expect_rc "S11.3 a committed .gitleaks.toml exits 2 (refused)" 2 "$rc"

B1C="$WORK/b1-inline"; rm -rf "$B1C"; git init -q -b main "$B1C"
( cd "$B1C"
  printf 'x\n' > README.md; g "$B1C" add -A; g "$B1C" commit -qm base
  python3 -c "import secrets;print('const t = \"ghp_'+secrets.token_hex(18)+'\" // gitleaks:allow')" > app.js
  g "$B1C" add -A; g "$B1C" commit -qm leak )
out="$(bash "$GLSCAN" "$B1C" 2>&1)"; rc=$?
expect_rc "S11.4 an inline 'gitleaks:allow' does NOT suppress — the finding is still reported" 1 "$rc"

B1D="$WORK/b1-gov"; mk_bad="$WORK/b1-govbad.txt"
printf 'not-a-fingerprint | some justification here | OWNER | 2026-12-03\n' > "$mk_bad"
out="$(bash "$GLSCAN" "$B1C" --governed-exceptions "$mk_bad" 2>&1)"; rc=$?
expect_rc "S11.5 a governed register with a malformed fingerprint exits 2" 2 "$rc"
printf '%s\n' "$(git -C "$B1C" rev-parse HEAD):app.js:github-pat:1" > "$WORK/b1-gov-nojust.txt"
out="$(bash "$GLSCAN" "$B1C" --governed-exceptions "$WORK/b1-gov-nojust.txt" 2>&1)"; rc=$?
expect_rc "S11.6 a governed entry with NO justification exits 2" 2 "$rc"

B1FP="$(git -C "$B1C" rev-parse HEAD):app.js:github-pat:1"
printf '%s | a real justification here | OWNER | 2026-12-03 | EXTRA\n' "$B1FP" > "$WORK/b1-gov-5f.txt"
out="$(bash "$GLSCAN" "$B1C" --governed-exceptions "$WORK/b1-gov-5f.txt" 2>&1)"; rc=$?
expect_rc "S11.7 a governed entry with FIVE fields exits 2 (exactly four required)" 2 "$rc"

printf '%s | a                   b | OWNER | 2026-12-03\n' "$B1FP" > "$WORK/b1-gov-pad.txt"
out="$(bash "$GLSCAN" "$B1C" --governed-exceptions "$WORK/b1-gov-pad.txt" 2>&1)"; rc=$?
expect_rc "S11.8 a justification padded with internal blanks exits 2 (whitespace is squeezed before the length floor)" 2 "$rc"

# ---------------------------------------------------------------------------
hdr "S12. B2 — AUDIT COVERAGE MUST BE ESTABLISHED, NOT ASSUMED"
say "  (a single-branch clone made --all-refs report clean over a one-branch view)"
# ---------------------------------------------------------------------------
SRC="$WORK/b2-origin.git"
# --initial-branch=main is REQUIRED, not cosmetic: a bare repository inherits the
# runner's init.defaultBranch, which is `master` on GitHub-hosted runners. Without
# this the clone's HEAD points at a ref that does not exist, the checkout is empty,
# and S12.1 fails on CI while passing on a workstation that defaults to `main`.
# Found on PR #28's first run — a fixture bug, not a product bug.
git init -q --bare --initial-branch=main "$SRC"
git clone -q "$SRC" "$WORK/b2-seed" 2>/dev/null
( cd "$WORK/b2-seed"
  git checkout -q -b main; printf 'x\n' > README.md
  g . add -A; g . commit -qm base; git push -q origin main
  git checkout -q -b feature/alpha main; printf 'a\n' > a.txt; g . add -A; g . commit -qm alpha; git push -q origin feature/alpha
  git checkout -q -b feature/beta main;  printf 'b\n' > b.txt; g . add -A; g . commit -qm beta;  git push -q origin feature/beta )
git clone -q "$SRC" "$WORK/b2-full"
git clone -q --single-branch -b main "file://$SRC" "$WORK/b2-partial"

out="$(bash "$SCAN" "$WORK/b2-full" --all-refs --require-full-refset 2>&1)"; rc=$?
expect_rc "S12.1 a complete clone establishes coverage and scans" 0 "$rc"
printf '%s' "$out" | grep -q 'coverage established' && ok "S12.2 it states the coverage it established" || no "S12.2 coverage not stated"

out="$(bash "$SCAN" "$WORK/b2-partial" --all-refs --require-full-refset 2>&1)"; rc=$?
expect_rc "S12.3 a PARTIAL clone FAILS CLOSED instead of auditing one branch" 2 "$rc"
printf '%s' "$out" | grep -q 'audit coverage cannot be established' && ok "S12.4 it names the coverage failure" || no "S12.4 failure reason not stated"

out="$(bash "$SCAN" "$WORK/b2-partial" --all-refs 2>&1)"; rc=$?
expect_rc "S12.5 without the flag the same partial clone reports PASS (this is the vacuum the flag closes)" 0 "$rc"

# S12.7 — a STALE remote-tracking tip must fail closed, not merely a short count.
git clone -q "$SRC" "$WORK/b2-stale"
( cd "$WORK/b2-seed"
  git checkout -q feature/beta; printf 'c\n' > c.txt; g . add -A; g . commit -qm "remote-only advance"; git push -q origin feature/beta )
out="$(bash "$SCAN" "$WORK/b2-stale" --all-refs --require-full-refset 2>&1)"; rc=$?
expect_rc "S12.7 a STALE remote-tracking tip fails closed (a count alone is not coverage)" 2 "$rc"
printf '%s' "$out" | grep -q 'STALE' && ok "S12.8 it names the staleness" || no "S12.8 staleness not named"

git init -q -b main "$WORK/b2-noorigin"
( cd "$WORK/b2-noorigin"; printf 'x\n' > README.md; g . add -A; g . commit -qm base )
out="$(bash "$SCAN" "$WORK/b2-noorigin" --all-refs --require-full-refset 2>&1)"; rc=$?
expect_rc "S12.6 no origin remote exits 2 (coverage cannot be established)" 2 "$rc"

# ---------------------------------------------------------------------------
hdr "SUMMARY"
# ---------------------------------------------------------------------------
say "  passed: $PASS   failed: $FAIL   skipped: $SKIP"
if [ "$FAIL" -ne 0 ]; then
  say "RESULT: FAIL — the scan-scope change is not behaving as specified"
  exit 1
fi
say "RESULT: PASS — detection is preserved and the scope correction behaves as specified"
exit 0
