#!/usr/bin/env node
'use strict';

/**
 * ATM-001-SEC-103 FEASIBILITY PROBE — trusted execution observer (PROTOTYPE).
 *
 * THIS IS NOT A CI GATE AND MUST NOT BE WIRED INTO CI AS ONE.
 *
 * It exists only to demonstrate, locally and measurably, the ONE boundary shape
 * that the nine review rounds never tested: an observer whose evidence and
 * expectation are OUTSIDE the run-time reach of the code it observes.
 *
 * Boundaries it actually creates on THIS machine:
 *
 *   1. MOUNT-NAMESPACE BOUNDARY. Each expected suite is executed inside a
 *      disposable container whose only mounts are the repository (read-only), a
 *      scratch directory containing no evidence, and node_modules (read-only).
 *      The observer's evidence directory is mounted into NO container, so the
 *      observed code cannot read or alter it: it is not in the observed code's
 *      filesystem namespace at all. (Measured: see negative-control NC2.)
 *
 *   2. IDENTITY IS PRODUCED BY THE OBSERVER, NOT REPORTED BY THE SUBJECT. There
 *      is no preload, no journal and no argv keying. The observer itself names
 *      `tests/<suite>` on the runner's command line and reads the Node test
 *      runner's own aggregate TAP block from the pipe it owns. Nothing the
 *      repository's scripts print is consulted, so the round-8 (env marker) and
 *      round-9 (leaked TAP directory) channels do not exist here.
 *
 *   3. EXPECTATION IS PINNED BY CONTENT HASH. The expected-suite list is read
 *      from a manifest whose sha256 must equal the value supplied out of band.
 *      An edited manifest is refused, not silently obeyed.
 *
 * WHAT IT DOES NOT DO — stated so this probe is not over-read:
 *
 *   * It does not solve code PROVENANCE. This file lives in the commit under
 *     test, so a pull request can edit it. In the real design the observer is
 *     invoked from a base-ref-pinned copy (pull_request_target / workflow_run /
 *     a reusable workflow pinned to a commit SHA). That wiring is a repository
 *     trust-posture change and is deliberately NOT implemented here.
 *   * It does not make "a test body executed" unforgeable. The Node runner's
 *     aggregate is escaped against child stdout (verified), but code running in
 *     the same container as the runner can in principle reach the runner's
 *     stdout descriptor via /proc. That residual is inherent to any mechanism
 *     that must produce evidence from the same machine that runs the code.
 *
 * Usage:
 *   node observer.js --repo <dir> --manifest <file> --pin <sha256>
 *                    [--evidence <dir>] [--scratch <dir>] [--node-modules <dir>]
 *                    [--image <image>] [--extra-mount <host>:<container>]...
 *
 * Exit: 0 every expected suite was observed to execute >= 1 test case and fail
 *       none; 1 an observed violation; 2 usage, provenance or setup error.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i === -1 ? dflt : argv[i + 1];
};
const opts = (name) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) if (argv[i] === name && argv[i + 1]) out.push(argv[i += 1]);
  return out;
};

const REPO = path.resolve(opt('--repo', '.'));
const MANIFEST = opt('--manifest');
const PIN = opt('--pin');
const EVIDENCE = path.resolve(opt('--evidence', path.join(os.tmpdir(), 'observer-evidence')));
const SCRATCH = path.resolve(opt('--scratch', path.join(os.tmpdir(), 'observer-scratch')));
const NODE_MODULES = opt('--node-modules', path.join(REPO, 'node_modules'));
const IMAGE = opt('--image', 'node:22');
const EXTRA_MOUNTS = opts('--extra-mount');
const JSON_OUT = opt('--json');

if (!MANIFEST || !PIN) {
  console.error('usage: node observer.js --repo <dir> --manifest <file> --pin <sha256> [...]');
  process.exit(2);
}

// ---------------------------------------------------------------------------
// 1. The expectation is pinned by content hash, out of band from the observer.
// ---------------------------------------------------------------------------

const manifestBytes = fs.readFileSync(MANIFEST);
const manifestHash = crypto.createHash('sha256').update(manifestBytes).digest('hex');
if (manifestHash !== PIN) {
  console.error('PROVENANCE REFUSAL: the expected-suite manifest does not match the pinned hash.');
  console.error(`  manifest : ${path.resolve(MANIFEST)}`);
  console.error(`  pinned   : ${PIN}`);
  console.error(`  actual   : ${manifestHash}`);
  console.error('  A manifest edited after the pin was taken is not obeyed. Refusing to observe.');
  process.exit(2);
}
const suites = manifestBytes.toString('utf8').split('\n')
  .map((l) => l.replace(/#.*$/, '').trim())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// 2. Evidence lives on the observer side, in a directory mounted into nothing.
// ---------------------------------------------------------------------------

fs.mkdirSync(EVIDENCE, { recursive: true, mode: 0o700 });
fs.mkdirSync(SCRATCH, { recursive: true });
fs.chmodSync(EVIDENCE, 0o700);
const JOURNAL = path.join(EVIDENCE, 'observer.jsonl');

/**
 * The runner's own aggregate counters, read from a TAP stream.
 *
 * MEASURED ON NODE 22.23.2 — the aggregate alone is NOT a measurement of
 * executed test bodies. A file that defines NO test at all reports:
 *
 *     ok 1 - environment.test.js
 *     1..1
 *     # tests 1   # pass 1        <-- the FILE is counted as one passing test
 *
 * The top-level TAP point is the file artefact, and its description is the
 * suite path/basename. A suite whose only top-level point is the file artefact
 * executed nothing, whatever the counters say. This mirrors the JUnit
 * file-artefact exclusion the frozen verifier already had to make (WP3-09 M-2).
 *
 * FAIL-CLOSED: more than one aggregate block means the stream is ambiguous
 * (a second writer reached the pipe) and the suite cannot be counted.
 */
function readTap(stdout, suite) {
  const lines = String(stdout).split('\n');
  const blocks = [];
  const points = [];
  for (const line of lines) {
    const p = line.match(/^(?:not )?ok \d+ - (.*)$/);   // column 0 only: top level
    if (p) points.push(p[1].trim());
  }
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^# tests (\d+)\s*$/);
    if (!m) continue;
    const block = { tests: Number(m[1]) };
    for (let j = i + 1; j < lines.length; j += 1) {
      const c = lines[j].match(/^# (pass|fail|skipped|cancelled|todo|suites) (\d+)\s*$/);
      if (!c) break;
      block[c[1]] = Number(c[2]);
    }
    blocks.push(block);
  }
  if (blocks.length !== 1) return { blocks: blocks.length, executed: null, failed: null };
  const b = blocks[0];
  const base = path.basename(suite);
  const only = points.length > 0
    && points.every((p) => p === suite || p === base || p.endsWith(`/${suite}`) || p.endsWith(`/${base}`));
  const counters = {
    blocks: 1,
    tests: b.tests,
    passed: b.pass || 0,
    failed: b.fail || 0,
    skipped: b.skipped || 0,
    cancelled: b.cancelled || 0,
    executed: (b.pass || 0) + (b.fail || 0)
  };
  if (only) return { ...counters, executed: 0, artefact: true };
  return { ...counters, artefact: false };
}

/** The single decision. Mutating this one predicate must defeat every control. */
const executedOk = (row) => row.executed !== null && row.executed >= 1 && row.failed === 0;

function observe(suite) {
  const hostPath = path.join(REPO, suite);
  if (!fs.existsSync(hostPath)) {
    return { suite, status: null, missing: true, blocks: 0, executed: null, stderr: 'suite absent from the pinned repository' };
  }
  const args = [
    'run', '--rm', '--network', 'none', '--user', '65534:65534',
    '-v', `${REPO}:/repo:ro`,
    '-v', `${NODE_MODULES}:/repo/node_modules:ro`,
    '-v', `${SCRATCH}:/scratch`,
    '-w', '/repo',
    '-e', 'NODE_ENV=test',
    '-e', 'HOME=/scratch',
    '-e', 'TMPDIR=/scratch'
  ];
  for (const m of EXTRA_MOUNTS) args.push('-v', m);
  args.push(IMAGE, 'node', '--test', '--test-reporter=tap', suite);

  const started = Date.now();
  const res = spawnSync('docker', args, { encoding: 'utf8', timeout: 600000, maxBuffer: 256 * 1024 * 1024 });
  const durationMs = Date.now() - started;
  const stdout = res.stdout || '';
  const stderr = res.stderr || '';

  // Evidence written by the observer, into a directory no container can see.
  fs.writeFileSync(path.join(EVIDENCE, `${path.basename(suite)}.tap`), stdout, { mode: 0o600 });
  fs.appendFileSync(JOURNAL, `${JSON.stringify({
    at: new Date().toISOString(),
    suite,
    status: res.status,
    durationMs,
    stdoutSha256: crypto.createHash('sha256').update(stdout).digest('hex')
  })}\n`);

  const counters = readTap(stdout, suite);
  return { suite, status: res.status, missing: false, durationMs, ...counters, stderr: stderr.trim().split('\n').slice(-1)[0] || '' };
}

// ---------------------------------------------------------------------------

const rows = suites.map(observe);
const violations = rows.filter((r) => !executedOk(r));

const lines = [];
lines.push('TRUST-BOUNDARY PROBE — observer.js (PROTOTYPE, not a CI gate)');
lines.push(`  repo            : ${REPO}`);
lines.push(`  image           : ${IMAGE}   (run as uid 65534, --network none)`);
lines.push(`  manifest        : ${path.resolve(MANIFEST)}`);
lines.push(`  manifest sha256 : ${manifestHash}  (PINNED, verified)`);
lines.push(`  evidence        : ${EVIDENCE}   mode 0700, mounted into no container`);
lines.push('');
lines.push('  SUITE                                        EXIT  BLOCKS  EXEC  PASS  FAIL  VERDICT');
lines.push('  -------------------------------------------- ---- ------- ----- ----- ----- -------');
for (const r of rows) {
  const verdict = r.missing ? 'ABSENT'
    : executedOk(r) ? 'observed'
      : r.artefact ? '*** FILE ARTEFACT ONLY ***' : '*** NOT OBSERVED ***';
  lines.push(`  ${path.basename(r.suite).padEnd(44)} ${String(r.status).padStart(4)} `
    + `${String(r.blocks).padStart(7)} ${String(r.executed === null ? '-' : r.executed).padStart(5)} `
    + `${String(r.passed === undefined ? '-' : r.passed).padStart(5)} ${String(r.failed === undefined ? '-' : r.failed).padStart(5)}  ${verdict}`);
}
lines.push('');
lines.push(`  suites observed : ${rows.filter((r) => executedOk(r)).length} of ${rows.length}`);
lines.push(`  violations      : ${violations.length}`);
lines.push(violations.length
  ? 'OBSERVER VERDICT: FAIL — a pinned suite was not observed to execute a test case'
  : 'OBSERVER VERDICT: PASS — every pinned suite was observed to execute test cases');
const text = lines.join('\n');
console.log(text);
if (JSON_OUT) {
  fs.writeFileSync(JSON_OUT, JSON.stringify({ manifestHash, evidence: EVIDENCE, rows, ok: violations.length === 0 }, null, 2));
}
process.exit(violations.length === 0 ? 0 : 1);
