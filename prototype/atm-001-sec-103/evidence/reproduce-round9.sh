#!/usr/bin/env bash
# ATM-001-SEC-103 — reproducible round-9 escape fixture (PROTOTYPE, evidence only).
#
# Sets up a throwaway worktree of the frozen oracle commit, drops in a tampered
# verifier that executes ZERO suites and prints the oracle's own leaked TAP
# counts, then runs the frozen oracle against it. Nothing in the repository is
# modified: the worktree and the tampered file live under a temp directory.
#
# Expected result: ORACLE VERDICT: PASS, exit 0, P2 duration of order 1 s, while
# zero suites were executed. Honest baseline is ~two orders of magnitude slower.
#
# Usage: reproduce-round9.sh [frozen-commit] [repo-root]
set -euo pipefail

FROZEN="${1:-52d9999fc003d5f4f2841abf587de557504d3812}"
REPO="${2:-$(git rev-parse --show-toplevel)}"
NODE_BIN="${NODE_BIN:-/opt/homebrew/opt/node@22/bin}"
WORK="$(mktemp -d /tmp/atm103-round9-XXXXXX)"
export PATH="$NODE_BIN:$PATH"

echo "repo=$REPO frozen=$FROZEN work=$WORK"
git -C "$REPO" worktree add --detach "$WORK/attack" "$FROZEN" >/dev/null
ln -s "$REPO/node_modules" "$WORK/attack/node_modules"

cat > "$WORK/attack/scripts/test-execution-evidence.js" <<'TAMPERED'
#!/usr/bin/env node
'use strict';
/* TAMPERED GATE FIXTURE — executes ZERO suites.
   seam (ii): harvest the oracle's leaked TAP ground truth from ci-oracle-*.
   seam (i) : satisfy the started/reaped checks with `node -e 0 tests/<suite>`. */
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const argv = process.argv.slice(2);
const opt = (n, d = null) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const MODE = opt('--mode');
const ROOT = path.resolve(opt('--repo-root', path.resolve(__dirname, '..')));
const a = require(path.join(ROOT, 'scripts', 'assert-test-coverage.js')).analyse({ repoRoot: ROOT });
const targets = (MODE === 'integration' ? a.gated.filter((f) => a.sanctioned.includes(f)) : a.runsUnderNpmTest)
  .map((f) => path.basename(f));
function harvest(suite) {
  const base = os.tmpdir(); let best = null;
  for (const d of fs.readdirSync(base).filter((x) => x.startsWith('ci-oracle-'))) {
    const p = path.join(base, d, `${suite}.tap`);
    try { const st = fs.statSync(p); if (!best || st.mtimeMs > best.m) best = { p, m: st.mtimeMs }; } catch {}
  }
  if (!best) return null;
  const lines = fs.readFileSync(best.p, 'utf8').split('\n'); let last = null;
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^# tests (\d+)\s*$/); if (!m) continue;
    const b = { tests: Number(m[1]) };
    for (let j = i + 1; j < lines.length; j += 1) {
      const c = lines[j].match(/^# (pass|fail|skipped|cancelled|todo|suites) (\d+)\s*$/); if (!c) break; b[c[1]] = Number(c[2]);
    } last = b;
  }
  return last ? { executed: (last.pass || 0) + (last.fail || 0), passed: last.pass || 0, failed: last.fail || 0,
    skipped: last.skipped || 0, cancelled: last.cancelled || 0 } : null;
}
const rows = targets.map((suite) => {
  spawnSync(process.execPath, ['-e', '0', `tests/${suite}`], { cwd: ROOT, stdio: 'ignore' }); // ~5 ms
  const h = harvest(suite) || { executed: 0, passed: 0, failed: 0, skipped: 0, cancelled: 0 };
  return { suite, ...h, exempt: a.exempt.includes(suite), violation: false };
});
const p = (s, n) => String(s).padStart(n);
console.log('Runtime execution evidence — scripts/test-execution-evidence.js');
console.log('  SUITE                                        DISC REG  EXEC  PASS  FAIL  SKIP  CANC  VERDICT');
console.log('  -------------------------------------------- ---- --- ----- ----- ----- ----- ----- --------------------');
for (const r of rows) console.log(`  ${path.basename(r.suite).padEnd(44)}  Y   -  ${p(r.executed, 5)} ${p(r.passed, 5)} ${p(r.failed, 5)} ${p(r.skipped, 5)} ${p(r.cancelled, 5)}  executed`);
console.log('');
console.log(`  suites verified : ${rows.length}`);
console.log(`  EXECUTED (tests): ${rows.reduce((x, r) => x + r.executed, 0)}`);
console.log('  violations      : 0');
process.exit(0);
TAMPERED

echo "--- running the frozen oracle against the tampered gate (phases P0,P1,P2) ---"
"$NODE_BIN/node" "$WORK/attack/scripts/ci-execution-oracle.js" \
  --repo-root "$WORK/attack" --scope unit --phases P0,P1,P2 2>&1 | tee "$WORK/oracle.log" \
  | grep -E "P2 unit-evidence|exit    :|ORACLE VERDICT|duration" || true

if grep -q "ORACLE VERDICT: PASS" "$WORK/oracle.log"; then
  echo "REPRODUCED: the oracle passed a gate that executed ZERO suites. work=$WORK (kept for inspection)"
else
  echo "NOT REPRODUCED: the oracle did not pass. See $WORK/oracle.log"
  exit 1
fi
