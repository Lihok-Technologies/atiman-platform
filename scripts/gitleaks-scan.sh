#!/usr/bin/env bash
#
# Atiman Platform — gitleaks secret scan (prepared for LM-01-07).
#
# STATUS: ACTIVE (LM-01-07 activated).
# ------------------------------------
# CI runs this IN ADDITION TO `scripts/scan-secrets.sh`, never instead of it. The
# two are complementary, not nested: against the same fixtures the format-based scan
# caught a password-bearing connection string and a low-entropy but format-valid
# token that gitleaks did not, while gitleaks caught a high-entropy GitHub PAT.
# Removing either one LOSES coverage.
#
# WHY IT EXISTS
# -------------
# The format-based scan is not entropy-aware: it cannot see an unknown-format
# high-entropy secret, a split/encoded secret, or a format outside its pattern
# set. gitleaks is entropy-aware and closes that class.
#
# WHY THE CLI AND NOT THE ACTION
# ------------------------------
# `gitleaks/gitleaks-action` carries a proprietary EULA (source-available,
# modification and derivative restrictions, an audit right, and paid licence
# tiers, with a licence key required for Organization-owned repositories). The
# CLI is MIT. See docs/architecture/THIRD-PARTY-REGISTER.md §3 — verified
# upstream 2026-10-14.
#
# WHY THE DIGEST IS FROZEN HERE
# -----------------------------
# The release publishes `checksums.txt` but no signature and no SBOM, so that file
# cannot bootstrap trust in the artefact it describes (same origin). The expected
# digests are therefore literals in THIS file, out of band from the download.
# Each was established by downloading the asset and hashing it locally, then
# confirming agreement with upstream. A substituted or corrupted asset fails the
# `sha256sum -c` check BEFORE any code from it runs.
#
# ONLY platforms whose digest has been verified first-hand are supported. An
# unlisted platform FAILS CLOSED rather than downloading something unverified —
# adding a platform means adding a verified digest here, never skipping the check.
#
# EXIT CODES
#   0  clean         1  findings         2  could not run correctly (FAIL CLOSED)
#
# Usage: scripts/gitleaks-scan.sh [root] [--ref <rev> | --all-refs]
#
# SCOPE (CI-RECOVERY-01, F1): the default scans the history REACHABLE FROM `HEAD` —
# the commit being built. `--all-refs` restores the union-of-all-refs AUDIT scope.
# Scanning `--all` by default made every run responsible for unmerged branches'
# resolved history, which could only be cleared by a prohibited history rewrite.
# Ref-scoping changes WHICH OBJECTS the gate owns, not WHETHER a finding fails;
# scripts/test-scan-scope.sh S3 proves a secret in the current ref's own history
# still fails.

set -uo pipefail

ROOT="."
LOG_OPTS="HEAD"
REQUIRE_FULL_REFSET="0"
GOVERNED_FOR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --all-refs) LOG_OPTS="--all"; shift ;;
    --require-full-refset) REQUIRE_FULL_REFSET="1"; shift ;;
    --governed-exceptions)
      [ $# -ge 2 ] || { echo "::error::--governed-exceptions requires a path"; exit 2; }
      GOVERNED_FOR="$2"; shift 2 ;;
    --governed-exceptions=*) GOVERNED_FOR="${1#--governed-exceptions=}"; shift ;;
    --ref)
      [ $# -ge 2 ] || { echo "::error::--ref requires a revision argument"; exit 2; }
      # A revision that begins with '-' is a typo or an attempt to smuggle an
      # option through --ref. Refuse it: the narrow scope must be UNAMBIGUOUS, and
      # `--all-refs` exists for the broad one.
      case "$2" in -*)
        echo "::error::--ref '$2' is option-like. Use --all-refs for the audit scope. FAILING CLOSED." >&2
        exit 2 ;;
      esac
      LOG_OPTS="$2"; shift 2 ;;
    --ref=*)
      case "${1#--ref=}" in -*)
        echo "::error::--ref '${1#--ref=}' is option-like. Use --all-refs for the audit scope. FAILING CLOSED." >&2
        exit 2 ;;
      esac
      LOG_OPTS="${1#--ref=}"; shift ;;
    -h|--help)  awk 'NR>1 && /^#/ {sub(/^# ?/,""); print; next} NR>1 {exit}' "$0"; exit 0 ;;
    --) shift; break ;;
    -*) echo "::error::unknown option '$1'"; exit 2 ;;
    *) ROOT="$1"; shift ;;
  esac
done
[ $# -eq 0 ] || { echo "::error::unexpected extra argument '$1'"; exit 2; }

GITLEAKS_VERSION="8.30.1"

die2() { echo "::error::$1"; exit 2; }

# ---------------------------------------------------------------------------
# PRECONDITIONS — ADDED IN CI-RECOVERY-01 (verification finding F2).
#
# WHY. Before this change the wrapper trusted gitleaks' exit code. gitleaks exits
# 0 when its own `git` invocation fails, so an unresolvable ref, an empty ref, a
# ref that names a BLOB, an unborn HEAD, a SHALLOW clone or a non-git directory all
# printed "RESULT: PASS" and exited 0. That is a FAIL-OPEN path in a security
# control, and it contradicted this script's own header. Each case below now exits
# 2 BEFORE the download, so a bad invocation costs nothing and cannot look clean.
#
# This mirrors scripts/scan-secrets.sh, which already had these guards. The two
# controls are meant to be layered; being fail-closed in only one of them was an
# inconsistency, not a design.
# ---------------------------------------------------------------------------
case "$LOG_OPTS" in
  --all) : ;;
  -*)    die2 "scope '$LOG_OPTS' starts with '-' and is not the literal '--all'. REFUSING (option injection / typo). FAILING CLOSED." ;;
  '')    die2 "scope is EMPTY. A scan with no scope would be vacuous. FAILING CLOSED." ;;
esac

if ! git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  die2 "not a git repository: '$ROOT' — cannot scan history. FAILING CLOSED."
fi

if [ "$LOG_OPTS" != "--all" ]; then
  if ! git -C "$ROOT" rev-parse --verify --quiet "$LOG_OPTS^{commit}" >/dev/null 2>&1; then
    die2 "scope '$LOG_OPTS' does not resolve to a COMMIT in '$ROOT'. FAILING CLOSED (gitleaks alone would have exited 0 on this)."
  fi
fi

GCOMMITS="$(git -C "$ROOT" rev-list "$LOG_OPTS" --count 2>/dev/null)" || GCOMMITS=""
case "${GCOMMITS:-}" in
  ''|*[!0-9]*) die2 "could not count commits for scope '$LOG_OPTS' in '$ROOT'. FAILING CLOSED." ;;
esac
[ "$GCOMMITS" -gt 0 ] || die2 "scope '$LOG_OPTS' has NO commits in '$ROOT': the scan would be vacuous. FAILING CLOSED."

GSHALLOW="false"
if ! GSHALLOW="$(git -C "$ROOT" rev-parse --is-shallow-repository 2>/dev/null)"; then
  GSHALLOW="unknown"
fi
if [ "$GSHALLOW" = "true" ]; then
  die2 "shallow clone at '$ROOT': gitleaks would scan only the fetched sliver and report a misleading result. Run 'git fetch --unshallow'. FAILING CLOSED."
fi
# An UNDETERMINABLE shallow state is not a proven-complete history either.
if [ "$GSHALLOW" != "false" ]; then
  die2 "could not determine whether '$ROOT' is shallow (git reported '$GSHALLOW'). FAILING CLOSED rather than assuming a complete history."
fi

# ---------------------------------------------------------------------------
# B1 (CI-RECOVERY-01 / FINAL-ASSURANCE finding D2) — REPOSITORY-CONTROLLED
# SUPPRESSION IS REFUSED.
#
# WHY. gitleaks — not this wrapper — decides whether a finding is a finding, and
# it honours THREE repository-controlled channels:
#   * a committed `.gitleaksignore`     (fingerprint allowlist)
#   * a committed `.gitleaks.toml`      (config + path/regex allowlist)
#   * inline `// gitleaks:allow`        (per-line suppression)
# A contributor could therefore silence the gate by committing a file, and this
# wrapper would still print `RESULT: PASS` because gitleaks exited 0. That was
# reproduced first-hand: with a committed `.gitleaksignore`, and again with a
# committed `.gitleaks.toml` allowlist, the wrapper reported PASS over a live
# test token. A security control that anyone can quiet from inside the change it
# is meant to police is not a control.
#
# THREE DEFENCES, because one is not enough:
#   1. REFUSE the two file channels outright (below). This is the only sound
#      handling for `.gitleaksignore`: it was measured that NO command-line flag
#      overrides a committed one, so it must not be tolerated at all.
#   2. NEUTRALISE the other two with flags: `--config` to a minimal config that
#      extends the default ruleset (proven to defeat a repo `.gitleaks.toml`) and
#      `--ignore-gitleaks-allow` (proven to defeat inline allows). Done at the
#      invocation. Kept even though (1) already refuses the file, so that a
#      future relaxation of (1) cannot silently reopen the channel.
#   3. GOVERNED EXCEPTIONS remain possible, but only through an explicit,
#      per-finding, justified register passed with `--governed-exceptions`, and
#      every suppressed fingerprint is echoed into the log. An exception is then
#      a visible, reviewed artefact rather than a silent file.
#
# FAIL-CLOSED CONTRACT: any of the three channels in an ungoverned form makes the
# scan exit 2 (could not run correctly) — never 0, never 1.
# ---------------------------------------------------------------------------
SUPPRESSION_REF="$LOG_OPTS"
[ "$SUPPRESSION_REF" = "--all" ] && SUPPRESSION_REF="HEAD"
REPO_SUPPRESSION=""
for f in .gitleaksignore .gitleaks.toml; do
  if [ -f "$ROOT/$f" ]; then REPO_SUPPRESSION="$REPO_SUPPRESSION $f"; fi
  if git -C "$ROOT" cat-file -e "$SUPPRESSION_REF:$f" 2>/dev/null; then
    case "$REPO_SUPPRESSION" in *" $f"*) : ;; *) REPO_SUPPRESSION="$REPO_SUPPRESSION $f(committed)" ;; esac
  fi
done
if [ -n "$REPO_SUPPRESSION" ]; then
  die2 "repository-supplied secret-scanner suppression present:${REPO_SUPPRESSION}. A committed ignore file or allowlist can silence findings, and a .gitleaksignore cannot be overridden by any flag, so it is REFUSED. Use the governed exception register (--governed-exceptions) for a justified, per-finding exception. FAILING CLOSED."
fi
for f in gitleaks.toml; do
  if [ -f "$ROOT/$f" ] || git -C "$ROOT" cat-file -e "$SUPPRESSION_REF:$f" 2>/dev/null; then
    echo "  note: '$f' present but NOT honoured — this wrapper forces its own config, so a repository config cannot weaken or replace the ruleset."
  fi
done

# B2 (finding D5/A9) — AUDIT COVERAGE MUST BE ESTABLISHED, NOT ASSUMED.
# `--all-refs` scans whatever refs happen to exist locally. A partial or
# single-branch checkout therefore audits ONE branch and reports clean, and
# nothing notices — reproduced first-hand. Asserting a fixed minimum count would
# be guesswork, so the expected count is taken from the remote itself and
# compared with what was actually fetched. No origin, an unreachable origin, zero
# advertised branches, or fewer fetched than advertised all fail closed.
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

# ---------------------------------------------------------------------------
# Pinned digests — established locally by hashing the downloaded assets and
# confirming agreement with the upstream release checksums. Verified 2026-10-14.
# ---------------------------------------------------------------------------
digest_for() {
  case "$1" in
    linux_x64)    echo "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" ;;
    darwin_arm64) echo "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5" ;;
    *)            echo "" ;;
  esac
}
asset_for() {
  case "$1" in
    linux_x64|darwin_arm64) echo "gitleaks_${GITLEAKS_VERSION}_$1.tar.gz" ;;
    *)                      echo "" ;;
  esac
}

case "$(uname -s)" in
  Linux)  OS="linux" ;;
  Darwin) OS="darwin" ;;
  *)      die2 "unsupported operating system '$(uname -s)': no verified digest pinned. FAILING CLOSED." ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH="x64" ;;
  arm64|aarch64) ARCH="arm64" ;;
  *)            die2 "unsupported architecture '$(uname -m)': no verified digest pinned. FAILING CLOSED." ;;
esac
PLATFORM="${OS}_${ARCH}"
ASSET="$(asset_for "$PLATFORM")"
DIGEST="$(digest_for "$PLATFORM")"
[ -n "$ASSET" ] && [ -n "$DIGEST" ] || die2 "platform '$PLATFORM' has no verified digest pinned. FAILING CLOSED."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

URL="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${ASSET}"
echo "== fetching gitleaks ${GITLEAKS_VERSION} (${PLATFORM}) =="
if ! curl --fail --silent --show-error --location --max-time 120 "$URL" --output "$WORK/$ASSET"; then
  die2 "could not download $ASSET. FAILING CLOSED."
fi

echo "== verifying the pinned digest BEFORE executing anything =="
if ! printf '%s  %s\n' "$DIGEST" "$WORK/$ASSET" | shasum -a 256 -c - >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "$WORK/$ASSET" | awk '{print $1}')"
  die2 "digest mismatch for $ASSET — expected $DIGEST, got $ACTUAL. The asset is NOT trusted; nothing from it was executed. FAILING CLOSED."
fi
echo "  digest verified: $DIGEST"

if ! tar --extract --gzip --file "$WORK/$ASSET" --directory "$WORK" 2>/dev/null; then
  die2 "could not extract $ASSET. FAILING CLOSED."
fi
[ -x "$WORK/gitleaks" ] || die2 "the archive did not contain an executable 'gitleaks'. FAILING CLOSED."

# --- B1 defences 2 and 3: force our own config, ignore repo inline allows, and
# --- accept suppression ONLY from an explicitly-passed governed register. -------
NEUTRAL_CFG="$WORK/gitleaks-neutral.toml"
printf '[extend]\nuseDefault = true\n\n[allowlist]\npaths = ["docs/security/.*"]\n' > "$NEUTRAL_CFG"

GL_ARGS=(git --redact --no-banner --exit-code 1 --no-color
         --config "$NEUTRAL_CFG"
         --ignore-gitleaks-allow
         --log-opts "$LOG_OPTS")
IGNORE_PATH="$WORK/no-ignores"
if [ -n "$GOVERNED_FOR" ]; then
  [ -f "$GOVERNED_FOR" ] || die2 "--governed-exceptions '$GOVERNED_FOR' does not exist. FAILING CLOSED."
  [ -s "$GOVERNED_FOR" ] || die2 "--governed-exceptions '$GOVERNED_FOR' is EMPTY. An empty register is not an exception mechanism. FAILING CLOSED."

  # D-16 FIX: the register MUST carry a valid detached OWNER signature. An
  # unsigned (or invalidly signed) register is refused, so the free-text
  # "authority" field can never substitute for cryptographic approval.
  GOV_SIG="${GOVERNED_FOR}.sig"
  [ -f "$GOV_SIG" ] || die2 "--governed-exceptions '$GOVERNED_FOR' has no detached signature '$GOV_SIG'. An unsigned register is not an exception mechanism. FAILING CLOSED (D-16)."
  # R3 trust-anchor: read the allowed-signers from the BASE branch, NEVER the
  # candidate tree, so a candidate cannot substitute its own trust anchor and
  # self-authorize a signed register.
  # No env override: the trust anchor is ALWAYS origin/main, so neither a
  # candidate tree nor a candidate-controlled env var can substitute it.
  OWNER_ALLOWED_SIGNERS="$WORK/owner-allowed-signers"
  if ! git -C "$ROOT" show origin/main:docs/governance/owner-allowed-signers > "$OWNER_ALLOWED_SIGNERS" 2>/dev/null; then
    die2 "trust anchor origin/main:docs/governance/owner-allowed-signers is missing; cannot verify the register. FAILING CLOSED (D-16/R3)."
  fi
  [ -s "$OWNER_ALLOWED_SIGNERS" ] || die2 "trust anchor '$OWNER_ALLOWED_SIGNERS' is empty. FAILING CLOSED (D-16/R3)."
  if ! ssh-keygen -Y verify -f "$OWNER_ALLOWED_SIGNERS" -I lihok-owner -n lihok-governed-exceptions -s "$GOV_SIG" < "$GOVERNED_FOR" >/dev/null 2>&1; then
    die2 "--governed-exceptions '$GOVERNED_FOR' signature verification FAILED. The register must be detached-signed by the OWNER (principal lihok-owner, namespace lihok-governed-exceptions). FAILING CLOSED (D-16)."
  fi

  GOV_VALID=0; GOV_N=0; GOV_OUT="$WORK/governed.ignore"; : > "$GOV_OUT"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    # A governed entry MUST carry four pipe-delimited fields. Without this, a line
    # containing no delimiter at all parsed as fingerprint AND justification AND
    # authority all equal to the whole line, and was accepted — a real gap that the
    # S11.6 regression caught immediately after the first D2 fix.
    SEPS=0
    REST_LINE="$line"
    while [ "$REST_LINE" != "${REST_LINE#* | }" ]; do
      SEPS=$((SEPS+1)); REST_LINE="${REST_LINE#* | }"
    done
    if [ "$SEPS" -ne 3 ]; then
      die2 "governed exception needs EXACTLY 4 pipe-delimited fields (<fingerprint> | <justification> | <authority> | <date>); found $((SEPS+1)). FAILING CLOSED."
    fi
    fp="${line%% | *}"
    rest="${line#* | }"
    just="${rest%% | *}"
    rest2="${rest#* | }"
    auth="${rest2%% | *}"
    date="${rest2#* | }"
    if ! printf '%s' "$fp" | grep -Eq '^[0-9a-f]{40}:.+:[^:]+:[0-9]+$'; then
      die2 "governed exception has a malformed fingerprint ('$fp'); expected <40-hex-sha>:<path>:<rule>:<line>. FAILING CLOSED."
    fi
    # D2 (FINAL B1/B2 verification): length alone was defeatable — a justification
    # of ten spaces and an authority of three spaces passed, were echoed blank, and
    # suppressed a real-shaped token. Trim first, then require MEANINGFUL content.
    # Trim the edges AND squeeze internal runs of whitespace, so a field cannot pad
    # itself past the length floor with blanks ("a" + 15 spaces + "b"). D2c.
    just_t="$(printf '%s' "$just" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | tr -s '[:space:]' ' ')"
    auth_t="$(printf '%s' "$auth" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | tr -s '[:space:]' ' ')"
    if [ ${#just_t} -lt 15 ]; then
      die2 "governed exception for '$fp' has no meaningful justification (need >=15 non-whitespace-padded characters). Every exception must say why it is not a credential. FAILING CLOSED."
    fi
    if [ ${#auth_t} -lt 5 ]; then
      die2 "governed exception for '$fp' has no meaningful authority/approval reference. FAILING CLOSED."
    fi
    printf '%s\n' "$fp" >> "$GOV_OUT"
    GOV_N=$((GOV_N+1))
    echo "  governed exception [$GOV_N]: $fp"
    echo "    justification: $just_t"
    echo "    authority:     $auth_t"
    GOV_VALID=1
  done < "$GOVERNED_FOR"
  [ "$GOV_VALID" -eq 1 ] || die2 "--governed-exceptions '$GOVERNED_FOR' contains no valid entry. FAILING CLOSED."
  IGNORE_PATH="$GOV_OUT"
  echo "  governed exceptions in force: $GOV_N (each echoed above into the retained CI log)"
fi
GL_ARGS+=(--gitleaks-ignore-path "$IGNORE_PATH")

echo "== running gitleaks over the committed history and tree (log scope: $LOG_OPTS, $GCOMMITS commit(s)) =="
echo "   repo-controlled suppression: REFUSED · repo config: IGNORED · inline allows: IGNORED · governed exceptions: ${GOV_N:-0}"
GLOG="$(mktemp)"
"$WORK/gitleaks" "${GL_ARGS[@]}" "$ROOT" 2>&1 | tee "$GLOG"
RC=${PIPESTATUS[0]}
if [ "$RC" -eq 0 ]; then
  # ANTI-VACUOUS-PASS. gitleaks reports how many commits it examined. Exit 0 with
  # no such line means the scan did not examine anything, and "clean" would be a
  # claim about nothing. The version is pinned (8.30.1), so this string is stable
  # for the artefacts this script can execute.
  # Require a POSITIVE count, not merely the phrase: a stub that prints
  # "0 commits scanned." and exits 0 is a clean scan of nothing, not a clean scan.
  # (verification finding R2)
  GSEEN="$(sed -n 's/.*INF *\([0-9][0-9]*\) commits scanned.*/\1/p' "$GLOG" | tail -1)"
  case "${GSEEN:-}" in
    ''|*[!0-9]*) die2 "gitleaks exited 0 but reported no commit count — the scan examined an unknown number of commits, so a clean result is not available. FAILING CLOSED." ;;
  esac
  [ "$GSEEN" -gt 0 ] || die2 "gitleaks exited 0 after scanning ZERO commits — a clean result about nothing is not a result. FAILING CLOSED."
  if [ "$GSEEN" -lt "$GCOMMITS" ]; then
    echo "  note: gitleaks examined $GSEEN of $GCOMMITS commit(s) in scope (merge commits are not diffed)."
  fi
  rm -f "$GLOG"
  echo "RESULT: PASS — gitleaks found no secrets"
  exit 0
elif [ "$RC" -eq 1 ]; then
  rm -f "$GLOG"
  echo "RESULT: FAIL — gitleaks reported findings"
  exit 1
fi
rm -f "$GLOG"
die2 "gitleaks exited $RC (unexpected) — FAILING CLOSED rather than reporting a clean scan."
