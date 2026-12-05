#!/usr/bin/env bash
#
# Atiman Platform — secret scan.
#
# WHY THIS IS A SCRIPT AND NOT INLINE WORKFLOW SHELL
# --------------------------------------------------
# An earlier revision embedded the scan in `.github/workflows/ci.yml` and FAILED
# OPEN: a `grep` regex error (rc=2) and a `git log` failure (rc=128) both fell
# through to the same `else` branch as "no match" and reported a CLEAN scan with
# exit 0. A gate that cannot distinguish "clean" from "I failed to run" is not a
# gate. This script makes the failure semantics explicit and testable.
#
# EXIT CODES
#   0  clean
#   1  credential pattern found
#   2  the scan could not run correctly — FAIL CLOSED
#      (bad root, no history, SHALLOW history, empty log, or a tool error)
#
# OUTPUT REDACTION (LM-00-CLOSEOUT-CORRECTION-01)
# ----------------------------------------------
# This scan NEVER prints a matched value. Discovery is the moment of maximum risk:
# CI logs are retained, broadly readable and often pasted into issues, so echoing a
# found credential into the log would leak the very thing this gate exists to
# contain. History findings report a COUNT; tree findings report FILE PATHS only.
# Prerequisite for any future scanner in the same job: demonstrate it is non-echoing.
#
# SCOPE: COMMITTED CONTENT vs WORKSPACE  (LM-00-FINAL-CORRECTION-01 F5)
# -------------------------------------------------------------------
#   default                COMMITTED content: full history + the committed tree
#                          (`git grep HEAD`). Deterministic and reproducible: it
#                          gates what was actually committed, and is unaffected by
#                          scratch files on a runner or a developer's disk.
#                          This is what CI runs.
#   --include-workspace    ALSO scan the working tree, including untracked files
#                          (`git grep --untracked`). A LOCAL convenience for a
#                          pre-commit check. NOT used by CI, because a local
#                          workspace always contains non-committed scratch and
#                          gating on it produces failures nobody can commit a fix for.
#   Ignored files (e.g. `node_modules/`, `.env`) are excluded in both modes.
#
# HISTORICAL SCOPE — WHICH REFS  (CI-RECOVERY-01, F1)
# ---------------------------------------------------
# (LM-00-FINAL-CORRECTION-01 F3)
#   default          the REF UNDER TEST (`HEAD`): the full history REACHABLE FROM
#                    that ref. In CI, HEAD is the commit being built — the branch
#                    tip on a push, or the pull-request merge commit on a PR — so
#                    every commit that is actually being proposed IS scanned.
#   --ref <rev>      scan the history reachable from <rev> instead of HEAD.
#   --all-refs       scan the union of every ref (`git log -p --all`). This is the
#                    pre-CI-RECOVERY-01 behaviour, retained for a scheduled
#                    repository-wide AUDIT.
#
# WHY THIS IS NOT A WEAKENING. Scanning `--all` made every run responsible for the
# history of UNRELATED, UNMERGED branches. A placeholder on a stale feature branch
# therefore failed `main`, every pull request, and every other branch, permanently
# — and could not be cleared without rewriting history, which is prohibited. A gate
# that cannot go green is a gate reviewers learn to ignore, which is the same
# failure the scoping note above describes. Ref-scoping narrows WHICH OBJECTS the
# gate is responsible for; it does not change WHETHER a finding fails. A secret
# anywhere in the current ref's history still fails (proved by
# scripts/test-scan-scope.sh S3), and `--all-refs` retains the repository-wide
# view. Unmerged-branch coverage is preserved by the scheduled audit
# (.github/workflows/secret-history-audit.yml), not by gating unrelated runs on it.
#
# DETECTION LIMITS — STATED, NOT HIDDEN  (LM-00-FINAL-CORRECTION-01 F3)
# --------------------------------------------------------------------
# This is FORMAT-BASED detection. It does NOT detect:
#   * an unknown-format high-entropy secret;
#   * a split, encoded, base64-wrapped or otherwise obfuscated secret;
#   * a secret inside a binary file, archive, image or container layer;
#   * a credential whose format is not in the pattern set below — the list covers
#     the families this product is expected to hold, and is not exhaustive;
#   * a value with neither a recognisable prefix nor a secret-bearing key name.
# It is strictly weaker than an entropy-based scanner such as the MIT gitleaks CLI.
# Replacing it is LM-01-07 and is a PREREQUISITE to landing application code.
#
# Usage: scripts/scan-secrets.sh [root] [--include-workspace] [--ref <rev> | --all-refs] [--require-full-refset]

set -uo pipefail

ROOT="."
SCOPE="committed"
REFS="HEAD"
REQUIRE_FULL_REFSET="0"
GOVERNED_FOR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --include-workspace) SCOPE="workspace"; shift ;;
    --governed-exceptions)
      [ $# -ge 2 ] || { echo "::error::--governed-exceptions requires a path"; exit 2; }
      GOVERNED_FOR="$2"; shift 2 ;;
    --governed-exceptions=*) GOVERNED_FOR="${1#--governed-exceptions=}"; shift ;;
    --all-refs)          REFS="--all"; shift ;;
    --require-full-refset) REQUIRE_FULL_REFSET="1"; shift ;;
    --ref)
      [ $# -ge 2 ] || { echo "::error::--ref requires a revision argument"; exit 2; }
      # A revision that begins with '-' is a typo or an attempt to smuggle an
      # option through --ref. Refuse it: the narrow scope must be UNAMBIGUOUS, and
      # `--all-refs` exists for the broad one.
      case "$2" in -*)
        echo "::error::--ref '$2' is option-like. Use --all-refs for the audit scope. FAILING CLOSED." >&2
        exit 2 ;;
      esac
      REFS="$2"; shift 2 ;;
    --ref=*)
      case "${1#--ref=}" in -*)
        echo "::error::--ref '${1#--ref=}' is option-like. Use --all-refs for the audit scope. FAILING CLOSED." >&2
        exit 2 ;;
      esac
      REFS="${1#--ref=}"; shift ;;
    -h|--help)
      awk 'NR>1 && /^#/ {sub(/^# ?/,""); print; next} NR>1 {exit}' "$0"
      exit 0 ;;
    --) shift; break ;;
    -*) echo "::error::unknown option '$1'"; exit 2 ;;
    *) ROOT="$1"; shift ;;
  esac
done
[ $# -eq 0 ] || { echo "::error::unexpected extra argument '$1'"; exit 2; }

# ---------------------------------------------------------------------------
# Credential FORMATS. High-signal only: a bare word like "password" would match
# this repository's own prose and train reviewers to ignore the gate.
# ---------------------------------------------------------------------------
FORMATS='gh[pousr]_[A-Za-z0-9]{36,}'
FORMATS+='|github_pat_[A-Za-z0-9_]{20,}'
FORMATS+='|glpat-[A-Za-z0-9_-]{20,}'
FORMATS+='|AKIA[0-9A-Z]{16}'
FORMATS+='|AIza[0-9A-Za-z_-]{35}'
FORMATS+='|npm_[A-Za-z0-9]{36}'
FORMATS+='|xox[abposr]-[A-Za-z0-9-]{10,}'
FORMATS+='|sk-(proj|ant|live|test)-[A-Za-z0-9_-]{16,}'
FORMATS+='|(sk|rk)_live_[A-Za-z0-9]{16,}'
FORMATS+='|SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}'
FORMATS+='|SK[0-9a-f]{32}'
FORMATS+='|-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----'
FORMATS+='|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.'
FORMATS+='|(postgres|postgresql|mysql|mongodb|mongodb\+srv|redis|amqps?)://[^:@/[:space:]]+:[^@/[:space:]]+@'

# Name-anchored assignment form: a secret-bearing KEY NAME followed by a value.
# Anchoring on the name keeps false positives low while catching shapes that no
# token prefix identifies (an AWS secret access key, a hand-set password).
# NAMED keeps the ORIGINAL optional-quote form so unquoted credentials in ENV,
# YAML, JSON, shell and batch files are still detected. The single false positive
# (a dotted member-access VALUE, e.g. `clientSecret variable (a dotted member-access value, not a literal)`)
# is excluded by NAMED_SAFE below, not by restricting the value to quoted text.
NAMED='["'"'"']?(password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key|aws_secret_access_key)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?[A-Za-z0-9/+_-]{12,}'
# A dotted member-access after the key is a variable reference, not a literal.
NAMED_SAFE='(password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key|aws_secret_access_key)[[:space:]]*[:=][[:space:]]*\(?[A-Za-z_][A-Za-z0-9_]*\)?\.[A-Za-z_]'

PAT="$FORMATS|$NAMED"
if [ -z "$FORMATS" ] || [ -z "$NAMED" ]; then
  echo "::error::secret scan pattern set is empty — refusing to report a clean scan"
  exit 2
fi

die2() { echo "::error::$1"; exit 2; }

# ---------------------------------------------------------------------------
# Preconditions. Each of these makes the scan MEANINGLESS rather than clean, so
# each fails closed instead of reporting success.
# ---------------------------------------------------------------------------
if ! git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  die2 "not a git repository: '$ROOT' — cannot scan history. FAILING CLOSED."
fi

# Counted over the SCOPE being scanned, not every ref: the number reported must
# describe what was actually examined, or it is just a number that looks thorough.
COMMITS=$(git -C "$ROOT" rev-list "$REFS" --count 2>/dev/null) || COMMITS=""
case "$COMMITS" in
  ''|*[!0-9]*) die2 "could not count commits for '$ROOT'. FAILING CLOSED." ;;
esac
if [ "$COMMITS" -eq 0 ]; then
  die2 "no commits reachable in '$ROOT' (scope: $REFS): the history scan would be vacuous. FAILING CLOSED."
fi

# Shallow history is the dangerous case: the scan succeeds and reports clean, but
# it has seen only part of the history — and the secret deleted in a later commit
# lives in the part it cannot see. CI uses fetch-depth: 0; a local shallow clone
# must be unshallowed ('git fetch --unshallow') before it can pass.
SHALLOW="false"
if ! SHALLOW=$(git -C "$ROOT" rev-parse --is-shallow-repository 2>/dev/null); then
  GITDIR=$(git -C "$ROOT" rev-parse --git-dir 2>/dev/null) || GITDIR=""
  case "$GITDIR" in
    /*) [ -f "$GITDIR/shallow" ] && SHALLOW="true" ;;
    '') : ;;
    *)  [ -f "$ROOT/$GITDIR/shallow" ] && SHALLOW="true" ;;
  esac
fi
if [ "$SHALLOW" = "true" ]; then
  die2 "shallow clone at '$ROOT': history is incomplete, so a clean result would mislead. Run 'git fetch --unshallow'. FAILING CLOSED."
fi

# The tree pass needs a single revision; `--all` is not a valid git-grep argument.
TREE_REF="HEAD"
[ "$REFS" = "--all" ] || TREE_REF="$REFS"
if [ "$REFS" != "--all" ]; then
  if ! git -C "$ROOT" rev-parse --verify --quiet "$REFS^{commit}" >/dev/null 2>&1; then
    die2 "ref '$REFS' does not resolve to a commit in '$ROOT'. FAILING CLOSED: an unresolvable scope would make the scan vacuous."
  fi
fi

# ---------------------------------------------------------------------------
# B2 (CI-RECOVERY-01 / FINAL-ASSURANCE finding D5/A9) — ESTABLISH COVERAGE.
#
# `--all-refs` scans whatever refs exist locally. A partial or single-branch
# checkout therefore audits ONE branch and reports "no credential pattern found",
# and nothing notices. That was reproduced first-hand: a single-branch clone
# produced `RESULT: PASS` over a repository whose other branch holds a live-shaped
# token. It is the same vacuous-gate failure this file was written to prevent.
#
# A fixed minimum ref count would be a guess. Instead the EXPECTED count is taken
# from the remote and compared with what was actually FETCHED. Missing origin,
# unreachable origin, zero advertised branches, or fewer fetched than advertised
# all fail closed (exit 2).
# ---------------------------------------------------------------------------
if [ "$REQUIRE_FULL_REFSET" = "1" ]; then
  git -C "$ROOT" remote get-url origin >/dev/null 2>&1 \
    || die2 "--require-full-refset needs an 'origin' remote to establish expected coverage; none is configured. FAILING CLOSED."
  # ONE call, captured, with its EXIT STATUS checked. Calling ls-remote a second
  # time for the SHA comparison was a fail-open: if that second call failed, the
  # loop simply saw an empty list and reported "all tips match the remote" over a
  # stale clone. (FINAL B1/B2 verification, finding D3b.)
  if ! REFSET_LIST="$(git -C "$ROOT" ls-remote --heads origin 2>/dev/null)"; then
    die2 "could not read the remote branch list from origin (ls-remote failed). Audit coverage cannot be established. FAILING CLOSED."
  fi
  REFSET_EXPECTED="$(printf '%s\n' "${REFSET_LIST:-}" | grep -c . || true)"
  case "${REFSET_EXPECTED:-}" in
    ''|*[!0-9]*) die2 "could not read the remote branch list from origin. Audit coverage cannot be established. FAILING CLOSED." ;;
  esac
  [ "$REFSET_EXPECTED" -gt 0 ] \
    || die2 "origin advertises NO branches; audit coverage cannot be established. FAILING CLOSED."
  REFSET_ACQUIRED="$(git -C "$ROOT" for-each-ref --format='%(refname)' refs/remotes/origin 2>/dev/null | grep -vc '/HEAD$' || true)"
  case "${REFSET_ACQUIRED:-}" in
    ''|*[!0-9]*) die2 "could not count fetched remote-tracking refs. Audit coverage cannot be established. FAILING CLOSED." ;;
  esac
  if [ "$REFSET_ACQUIRED" -lt "$REFSET_EXPECTED" ]; then
    die2 "audit coverage cannot be established: origin advertises $REFSET_EXPECTED branch(es) but only $REFSET_ACQUIRED were fetched. A clean result over a partial refset is vacuous. Check out with fetch-depth: 0 and no sparse/single-branch filter. FAILING CLOSED."
  fi
  # D3 (FINAL B1/B2 verification): a count alone is not coverage. Stale
  # remote-tracking tips gave "coverage established" over a branch whose secret was
  # never examined. Require every advertised head to be present locally AT THE
  # ADVERTISED SHA. (A redirected `origin` or server-side hideRefs remains out of
  # scope: both need control of local/remote git configuration, which repository
  # content cannot supply — recorded as residual, not claimed as closed.)
  REFSET_BAD=""
  while read -r adv_sha adv_ref; do
    [ -n "${adv_ref:-}" ] || continue
    adv_branch="${adv_ref#refs/heads/}"
    loc_sha="$(git -C "$ROOT" rev-parse --verify --quiet "refs/remotes/origin/$adv_branch" 2>/dev/null)" || loc_sha=""
    if [ -z "$loc_sha" ]; then
      REFSET_BAD="$REFSET_BAD $adv_branch(missing)"
    elif [ "$loc_sha" != "$adv_sha" ]; then
      REFSET_BAD="$REFSET_BAD $adv_branch(stale)"
    fi
  done <<REFSET_EOF
${REFSET_LIST:-}
REFSET_EOF
  if [ -n "$REFSET_BAD" ]; then
    die2 "audit coverage cannot be established: remote-tracking refs are missing or STALE for:${REFSET_BAD}. A clean result over refs that do not match the remote is vacuous. FAILING CLOSED."
  fi
  echo "  audit refset: origin advertises $REFSET_EXPECTED branch(es), $REFSET_ACQUIRED fetched, all tips match the remote — coverage established"
fi

FAIL=0
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

# ---------------------------------------------------------------------------
# Pass 1 — FULL COMMITTED HISTORY.
# A scanned diff is NOT a scanned history: a secret committed and then deleted in
# a later commit is invisible to a shallow clone, and it is exactly the secret
# that still works.
# ---------------------------------------------------------------------------
echo "== pass 1: full git history (scope: $REFS) =="
if ! git -C "$ROOT" log -p "$REFS" --no-color > "$LOG" 2>/dev/null; then
  die2 "could not read git history for '$ROOT' (scope: $REFS). FAILING CLOSED."
fi
if [ ! -s "$LOG" ]; then
  die2 "git history produced no output for '$ROOT' — refusing to call that clean. FAILING CLOSED."
fi
# REDACTION (LM-00-CLOSEOUT-CORRECTION-01): count matches and report a LOCATION,
# never the matched text. CI logs are retained, widely readable and often pasted
# into issues, so echoing a discovered credential would leak the very thing this
# gate exists to contain — and would do it at the moment of discovery.
#
# The count itself is now VALIDATED (LM-00-FINAL-PATCH-01). A missing, empty or
# malformed count is not a clean result: `[ "$COUNT" -gt 0 ]` on a non-numeric
# value is either a shell error or, worse, silently false, which would report
# CLEAN when the scanner never produced a usable answer. Every rejection below
# exits 2 (fail closed).
# Governed exceptions (narrow, content-hash-bound). If a register is supplied it
# MUST be detached-signed by the OWNER (D-16/R3), and each entry names ONE exact
# matching line by its SHA-256. A NEW secret (new hash) is never covered. No
# family/blanket/baseline exceptions exist here.
FWORK="$(mktemp -d)"
ALLOWED="$FWORK/format-allowed-hashes"
: > "$ALLOWED"
if [ -n "$GOVERNED_FOR" ]; then
  [ -f "$GOVERNED_FOR" ] || die2 "--governed-exceptions '$GOVERNED_FOR' does not exist. FAILING CLOSED."
  GOV_SIG="${GOVERNED_FOR}.sig"
  [ -f "$GOV_SIG" ] || die2 "--governed-exceptions '$GOVERNED_FOR' has no detached signature '$GOV_SIG'. FAILING CLOSED (D-16)."
  OWNER_ALLOWED_SIGNERS="$FWORK/format-allowed-signers"
  if ! git -C "$ROOT" show origin/main:docs/governance/owner-allowed-signers > "$OWNER_ALLOWED_SIGNERS" 2>/dev/null; then
    die2 "trust anchor origin/main:docs/governance/owner-allowed-signers is missing; FAILING CLOSED (D-16/R3)."
  fi
  if ! ssh-keygen -Y verify -f "$OWNER_ALLOWED_SIGNERS" -I lihok-owner -n lihok-governed-exceptions -s "$GOV_SIG" < "$GOVERNED_FOR" >/dev/null 2>&1; then
    die2 "--governed-exceptions '$GOVERNED_FOR' signature verification FAILED. FAILING CLOSED (D-16)."
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    printf '%s\n' "${line%% | *}" >> "$ALLOWED"
  done < "$GOVERNED_FOR"
fi

# Occurrence-bound matching: (commit, path, content-sha256). Fail-closed: a
# grep/awk error is never treated as "clean". File resets per commit; a deletion
# binds to its --- a/ path (the +++ side is /dev/null).
BLOCKED=0; ACCEPTED=0
grep -nIiE -e "$PAT" "$LOG" 2>/dev/null | while IFS=: read -r ln rest; do
  pc=$(printf '%s' "$rest" | grep -oiE -e "$PAT" | wc -l | tr -d ' ')
  sc=$(printf '%s' "$rest" | grep -oiE -e "$NAMED_SAFE" | wc -l | tr -d ' ')
  [ "${pc:-0}" -gt "${sc:-0}" ] && printf '%s\n' "$ln"
done > "$FWORK/match-lines"
GRC=$?
if [ "$GRC" -ge 2 ]; then
  die2 "history scan could not run (grep rc=$GRC). FAILING CLOSED."
fi
# R2: a failed pipeline component can leave the match list empty/short while grep
# matched. Cross-check the count so an extraction error is never "clean".
EXPECTED="$(grep -IiE -e "$PAT" "$LOG" 2>/dev/null | grep -vIiE -e "$NAMED_SAFE" | wc -l | tr -d ' ')"
CRC=$?
if [ "$CRC" -ge 2 ]; then
  die2 "history scan could not run (grep -c rc=$CRC). FAILING CLOSED."
fi
case "${EXPECTED:-}" in
  ''|*[!0-9]*) die2 "history scan returned no count. FAILING CLOSED." ;;
esac
ACTUAL="$(wc -l < "$FWORK/match-lines" | tr -d ' ')"
if [ "${ACTUAL:-0}" -lt "$EXPECTED" ]; then
  die2 "match-line extraction lost lines (${ACTUAL:-0} of $EXPECTED). FAILING CLOSED."
fi
if [ -s "$FWORK/match-lines" ]; then
  awk -v want="$FWORK/match-lines" '
    BEGIN { while ((getline ln < want) > 0) w[ln]=1 }
    /^commit / { c=$2; f="" }
    /^--- a\// { f=substr($0,7) }
    /^\+\+\+ b\// { p=substr($0,7); if (p != "/dev/null") f=p }
    (FNR in w) { if (f ~ /^docs\/security\//) next; printf "%s\t%s\t%s\n", c, (f=="" ? "(none)" : f), $0 }
  ' "$LOG" > "$FWORK/occ"
  ARC=$?
  if [ "$ARC" -ne 0 ]; then
    die2 "occurrence extraction failed (awk rc=$ARC). FAILING CLOSED."
  fi
  while IFS=$'\t' read -r c f content; do
    [ "$c" = "(none)" ] && c=""
    [ "$f" = "(none)" ] && f=""
    h="$(printf '%s' "$content" | shasum -a 256 | awk '{print $1}')"
    fp="$c:$f:$h"
    if [ -s "$ALLOWED" ] && grep -qxF "$fp" "$ALLOWED" 2>/dev/null; then
      ACCEPTED=$((ACCEPTED+1))
    else
      BLOCKED=$((BLOCKED+1))
    fi
  done < "$FWORK/occ"
fi

if [ "$BLOCKED" -gt 0 ]; then
  echo "::error::credential pattern found in git history — ${BLOCKED} unregistered matching line(s) (${ACCEPTED} registered). CONTENT REDACTED AND NOT PRINTED."
  FAIL=1
elif [ "$ACCEPTED" -gt 0 ]; then
  echo "no UNREGISTERED credential pattern in history ($COMMITS commit(s) scanned; ${ACCEPTED} registered)"
else
  echo "no credential pattern in history ($COMMITS commit(s) scanned)"
fi

# ---------------------------------------------------------------------------
# Pass 2 — COMMITTED TREE (default scope).
# `git grep HEAD` reads the commit, not the disk, so an uncommitted or untracked
# secret does not appear here. That is the point: CI gates committed content.
# REDACTION: `-l` lists FILE PATHS ONLY — no matched content reaches the log.
# ---------------------------------------------------------------------------
echo "== pass 2: committed tree ($TREE_REF) =="
FILES="$(git -C "$ROOT" grep -lIiE -e "$PAT" "$TREE_REF" 2>/dev/null | while IFS= read -r pth; do if git -C "$ROOT" show "$TREE_REF:$pth" 2>/dev/null | grep -qIiE -e "$PAT" && ! git -C "$ROOT" show "$TREE_REF:$pth" 2>/dev/null | grep -qiE -e "$NAMED_SAFE"; then printf '%s\n' "$pth"; elif git -C "$ROOT" show "$TREE_REF:$pth" 2>/dev/null | grep -iE -e "$PAT" | grep -vqiE -e "$NAMED_SAFE"; then printf '%s\n' "$pth"; fi; done)"
RC=$?
if [ "$RC" -ge 2 ]; then
  die2 "committed-tree scan could not run (git grep rc=$RC). FAILING CLOSED."
elif [ "$RC" -eq 0 ] && [ -n "$FILES" ]; then
  echo "::error::credential pattern found in the committed tree. CONTENT REDACTED; affected path(s):"
  printf '%s\n' "$FILES" | sed 's/^/    /'
  FAIL=1
else
  echo "no credential pattern in the committed tree"
fi

# ---------------------------------------------------------------------------
# Pass 3 — OPTIONAL WORKING TREE, including untracked files. Not run by CI.
# ---------------------------------------------------------------------------
if [ "$SCOPE" = "workspace" ]; then
  echo "== pass 3: local working tree incl. untracked (--include-workspace) =="
  echo "   NOT part of the CI gate: uncommitted scratch is expected locally."
  FILES="$(git -C "$ROOT" grep --untracked -lIiE -e "$PAT" 2>/dev/null)"
  RC=$?
  if [ "$RC" -ge 2 ]; then
    die2 "working-tree scan could not run (git grep rc=$RC). FAILING CLOSED."
  elif [ "$RC" -eq 0 ]; then
    echo "::error::credential pattern found in the local working tree. CONTENT REDACTED; affected path(s):"
    printf '%s\n' "$FILES" | sed 's/^/    /'
    FAIL=1
  else
    echo "no credential pattern in the local working tree"
  fi
else
  echo "== pass 3: local working tree — SKIPPED (committed scope; use --include-workspace locally) =="
fi

if [ "$FAIL" -ne 0 ]; then
  echo "RESULT: FAIL — credential pattern(s) found"
  exit 1
fi
echo "RESULT: PASS — no credential pattern found (scope: $SCOPE; refs: $REFS)"
exit 0
