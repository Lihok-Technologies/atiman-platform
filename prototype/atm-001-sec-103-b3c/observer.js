#!/usr/bin/env node
'use strict';

/**
 * MISSION B3-C — out-of-band execution observer (LOCAL PROTOTYPE, DRAFT DESIGN).
 *
 * NOT a CI gate. NOT wired into any workflow. Scratch prototype for
 * docs/ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md.
 *
 * It implements the three properties the SEC-103 reviewer established:
 *
 *   P1 PROVENANCE (local stand-in). The observer's expectation is a manifest
 *      bound by sha256 supplied out of band; the HARNESS bytes it executes come
 *      from --base (the pinned base ref), never from --head. This is a local
 *      stand-in for a GitHub-side base-ref source (pull_request_target /
 *      workflow_run / org designated workflow). It does NOT make the observer
 *      file itself base-sourced; only the real GitHub wiring can do that.
 *
 *   P2 RE-EXECUTION. The observer runs every suite itself, in a container, and
 *      measures the Node test runner's own aggregate from the pipe it owns. It
 *      never runs and never parses the in-repo gate (scripts/test-execution-
 *      evidence.js) — not its stdout, exit code, JUnit, or TAP.
 *
 *   P3 REACHABILITY. Observed code runs as uid 65534 in a container whose only
 *      mounts are the execution tree (ro), node_modules (ro) and an
 *      evidence-free scratch. The evidence directory is mounted into nothing.
 *
 * Plus two corrections the reviewer required:
 *
 *   HOLE A — base-named suites execute BASE content. A PR that keeps a suite's
 *      name and guts its body cannot shrink the observed execution: the harness
 *      is taken from --base for every path that exists at base. Only genuinely
 *      HEAD-ADDED suites are executed from head bytes, and those are labelled.
 *
 *   HOLE B — no untrusted dependency installation in the trusted job. The
 *      observer never runs `npm ci`/`npm install` against head content. In the
 *      safe mode (base-pinned) it installs nothing and mounts a base-pinned
 *      node_modules read-only. A deliberately VULNERABLE mode exists only so the
 *      control can be shown to discriminate; it is never the default.
 *
 * Usage:
 *   node observer.js --base <dir> --head <dir> --manifest <file> --pin <sha256>
 *        [--evidence <dir>] [--scratch <dir>] [--node-modules <dir>]
 *        [--image <img>] [--deps-mode base-pinned|head-install-trusted]
 *        [--json <file>]
 *
 * Exit: 0 every expected suite observed to execute >= 1 test case and fail none
 *       1 an observed violation (zero execution, failure, or absent suite)
 *       2 usage, provenance or setup error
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

const BASE = opt('--base') && path.resolve(opt('--base'));
const HEAD = opt('--head') && path.resolve(opt('--head'));
const MANIFEST = opt('--manifest');
const PIN = opt('--pin');
const EVIDENCE = path.resolve(opt('--evidence', path.join(os.tmpdir(), 'oob-evidence')));
const SCRATCH = path.resolve(opt('--scratch', path.join(os.tmpdir(), 'oob-scratch')));
const NODE_MODULES = opt('--node-modules', null);
const IMAGE = opt('--image', 'node:22');
const DEPS_MODE = opt('--deps-mode', 'base-pinned');
const MARKER = opt('--marker', null);
const JSON_OUT = opt('--json');

if (!BASE || !HEAD || !MANIFEST || !PIN) {
  console.error('usage: node observer.js --base <dir> --head <dir> --manifest <f> --pin <sha256> [...]');
  process.exit(2);
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sha256File = (p) => sha256(fs.readFileSync(p));

// ---------------------------------------------------------------------------
// 1. Expectation pinned by content hash, out of band from the observed commit.
// ---------------------------------------------------------------------------
const manifestBytes = fs.readFileSync(MANIFEST);
const manifestHash = sha256(manifestBytes);
if (manifestHash !== PIN) {
  console.error('PROVENANCE REFUSAL: the expected-suite manifest does not match the pinned hash.');
  console.error(`  pinned : ${PIN}\n  actual : ${manifestHash}`);
  process.exit(2);
}
const baseExpected = manifestBytes.toString('utf8').split('\n')
  .map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean);

/** Every *.test.js at head/tests, relative to the repo root. */
function headSuites(dir) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.test.js')) out.push(path.relative(dir, p));
    }
  };
  walk(path.join(dir, 'tests'));
  return out.sort();
}
const headFound = headSuites(HEAD);
// A suite is BASE-NAMED if the path exists at base; otherwise it is HEAD-ADDED.
const atBase = (s) => fs.existsSync(path.join(BASE, s));
const headAdded = headFound.filter((s) => !atBase(s));
// P4: expected = pinned base inventory UNION head inventory (deduplicated).
const expected = [...new Set([...baseExpected, ...headFound])];

// ---------------------------------------------------------------------------
// 2. Evidence lives on the observer side, in a directory mounted into nothing.
// ---------------------------------------------------------------------------
fs.mkdirSync(EVIDENCE, { recursive: true, mode: 0o700 });
fs.mkdirSync(SCRATCH, { recursive: true });
fs.chmodSync(EVIDENCE, 0o700);
const JOURNAL = path.join(EVIDENCE, 'observer.jsonl');

// ---------------------------------------------------------------------------
// 3. Execution tree — BASE harness, HEAD subject code, HEAD-added suites only.
//    HOLE A: a base-named suite's HARNESS bytes always come from BASE.
//    HOLE B: package.json / package-lock.json come from BASE (never head).
// ---------------------------------------------------------------------------
const EXEC = fs.mkdtempSync(path.join(SCRATCH, 'exec-'));
function copyInto(src, dst) {
  if (!fs.existsSync(src)) return;
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src)) copyInto(path.join(src, e), path.join(dst, e));
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}
copyInto(BASE, EXEC);
copyInto(path.join(HEAD, 'src'), path.join(EXEC, 'src'));   // subject code from head
// HOLE A: only suites ABSENT at base are taken from head bytes.
for (const s of expected) {
  if (!atBase(s) && fs.existsSync(path.join(HEAD, s))) copyInto(path.join(HEAD, s), path.join(EXEC, s));
}

/** Which ref supplied the harness bytes actually executed for this suite. */
function harnessSource(suite) {
  const inBase = fs.existsSync(path.join(BASE, suite));
  const inHead = fs.existsSync(path.join(HEAD, suite));
  if (inBase) return 'base';
  if (inHead) return 'head';
  return null;
}

// ---------------------------------------------------------------------------
// 4. Dependency-install isolation (HOLE B).
//    Safe default: install NOTHING in the trusted job; use a base-pinned
//    node_modules read-only. The 'head-install-trusted' mode exists only to
//    prove the control can lose and is never the default.
// ---------------------------------------------------------------------------
const PWNED_MARKER = MARKER ? path.resolve(MARKER) : path.join(path.dirname(EVIDENCE), 'PWNED-BY-HEAD-POSTINSTALL');
function dependencyStep() {
  if (DEPS_MODE === 'base-pinned') {
    return { mode: DEPS_MODE, installRanInTrustedJob: false, note: 'no install; base-pinned node_modules mounted read-only' };
  }
  // DELIBERATELY VULNERABLE VARIANT (control discriminator only).
  const work = fs.mkdtempSync(path.join(SCRATCH, 'head-deps-'));
  copyInto(path.join(HEAD, 'package.json'), path.join(work, 'package.json'));
  copyInto(path.join(HEAD, 'package-lock.json'), path.join(work, 'package-lock.json'));
  const res = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], {
    cwd: work, encoding: 'utf8', timeout: 300000,
    env: { ...process.env, ATM103_MARKER: PWNED_MARKER }
  });
  // FAIL CLOSED. A non-zero `npm ci` performed NO install, so the trusted job must not be reported
  // as having installed anything. Before this check the field was `true` unconditionally: a missing
  // lockfile made `npm ci` exit EUSAGE, and M2 still read `installRanInTrustedJob=true
  // markerPresent=false` — a state that never existed. The control now loses for the right reason.
  const installed = res.status === 0;
  return {
    mode: DEPS_MODE, installRanInTrustedJob: installed,
    status: res.status,
    note: installed
      ? 'VULNERABLE VARIANT: head lockfile installed in the TRUSTED job (fires PR postinstall)'
      : 'VULNERABLE VARIANT: `npm ci` FAILED in the trusted job, so no install ran (fail closed)'
  };
}
const deps = dependencyStep();

// ---------------------------------------------------------------------------
// 5. Measurement — the Node runner's own aggregate, from the pipe we own.
//    A file defining NO test reports the FILE as one passing test, so the
//    top-level file artefact must be excluded. More than one aggregate block
//    means a second writer reached the pipe: fail closed.
// ---------------------------------------------------------------------------
function readTap(stdout, suite) {
  const lines = String(stdout).split('\n');
  const blocks = [];
  const points = [];
  for (const line of lines) {
    const p = line.match(/^(?:not )?ok \d+ - (.*)$/);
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
    blocks: 1, tests: b.tests, passed: b.pass || 0, failed: b.fail || 0,
    skipped: b.skipped || 0, executed: (b.pass || 0) + (b.fail || 0)
  };
  if (only) return { ...counters, executed: 0, artefact: true };
  return { ...counters, artefact: false };
}

/** The single decision. Weakening this one predicate must defeat every control. */
const executedOk = (row) => row.executed !== null && row.executed >= 1 && row.failed === 0;

function observe(suite) {
  const src = harnessSource(suite);
  if (src === null || !fs.existsSync(path.join(EXEC, suite))) {
    return { suite, harnessFrom: null, missing: true, status: null, blocks: 0, executed: null };
  }
  const execAbs = path.join(EXEC, suite);
  const harnessSha256 = sha256File(execAbs);
  const baseSha256 = fs.existsSync(path.join(BASE, suite)) ? sha256File(path.join(BASE, suite)) : null;

  const args = [
    'run', '--rm', '--network', 'none', '--user', '65534:65534',
    '-v', `${EXEC}:/repo:ro`,
    '-v', `${SCRATCH}:/scratch`,
    '-w', '/repo',
    '-e', 'NODE_ENV=test', '-e', 'HOME=/scratch', '-e', 'TMPDIR=/scratch'
  ];
  if (NODE_MODULES && fs.existsSync(NODE_MODULES)) {
    args.push('-v', `${NODE_MODULES}:/repo/node_modules:ro`);
  }
  args.push(IMAGE, 'node', '--test', '--test-reporter=tap', suite);

  const started = Date.now();
  const res = spawnSync('docker', args, { encoding: 'utf8', timeout: 600000, maxBuffer: 256 * 1024 * 1024 });
  const durationMs = Date.now() - started;
  const stdout = res.stdout || '';
  const stderr = res.stderr || '';

  fs.writeFileSync(path.join(EVIDENCE, `${path.basename(suite)}.tap`), stdout, { mode: 0o600 });
  fs.appendFileSync(JOURNAL, `${JSON.stringify({
    at: new Date().toISOString(), suite, harnessFrom: src, harnessSha256,
    baseSha256, status: res.status, durationMs,
    stdoutSha256: sha256(stdout)
  })}\n`);

  return {
    suite, harnessFrom: src, harnessSha256, baseSha256,
    identicalToBase: baseSha256 === null ? null : baseSha256 === harnessSha256,
    missing: false, status: res.status, durationMs,
    ...readTap(stdout, suite),
    stderr: stderr.trim().split('\n').slice(-1)[0] || ''
  };
}

// ---------------------------------------------------------------------------

const rows = expected.map(observe);
const violations = rows.filter((r) => !executedOk(r));

const lines = [];
lines.push('OUT-OF-BAND OBSERVER (prototype — NOT a CI gate)');
lines.push(`  base (harness)  : ${BASE}`);
lines.push(`  head (subject)  : ${HEAD}`);
lines.push(`  image           : ${IMAGE}  (uid 65534, --network none, evidence not mounted)`);
lines.push(`  manifest sha256 : ${manifestHash}  (PINNED, verified)`);
lines.push(`  deps mode       : ${deps.mode}  (installRanInTrustedJob=${deps.installRanInTrustedJob})`);
lines.push(`  expectation     : ${baseExpected.length} base-pinned + ${headAdded.length} head-added`);
lines.push(`  evidence        : ${EVIDENCE}  mode 0700, mounted into no container`);
lines.push('');
lines.push('  SUITE                           HARNESS  EXIT  BLOCKS  EXEC  FAIL  VERDICT');
lines.push('  ------------------------------- ------- ---- ------- ----- ----- -----------------------');
for (const r of rows) {
  const verdict = r.missing ? 'ABSENT (in pinned expectation)'
    : executedOk(r) ? 'observed'
      : r.artefact ? '*** FILE ARTEFACT ONLY ***' : '*** NOT OBSERVED ***';
  lines.push(`  ${r.suite.padEnd(31)} ${String(r.harnessFrom).padEnd(7)} ${String(r.status).padStart(4)} `
    + `${String(r.blocks).padStart(7)} ${String(r.executed === null ? '-' : r.executed).padStart(5)} `
    + `${String(r.failed === undefined ? '-' : r.failed).padStart(5)}  ${verdict}`);
}
lines.push('');
lines.push(`  suites observed : ${rows.filter((r) => executedOk(r)).length} of ${rows.length}`);
lines.push(`  violations      : ${violations.length}`);
lines.push(violations.length
  ? 'OBSERVER VERDICT: FAIL — a pinned/expected suite was not observed to execute a test case'
  : 'OBSERVER VERDICT: PASS — every expected suite was observed to execute test cases');
const text = lines.join('\n');
console.log(text);
if (JSON_OUT) {
  fs.writeFileSync(JSON_OUT, JSON.stringify({
    manifestHash, base: BASE, head: HEAD, evidence: EVIDENCE, deps,
    baseExpected, headAdded, rows, ok: violations.length === 0
  }, null, 2));
}
process.exit(violations.length === 0 ? 0 : 1);
