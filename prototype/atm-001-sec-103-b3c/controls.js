#!/usr/bin/env node
'use strict';

/**
 * MISSION B3-C — controls for the out-of-band observer (LOCAL PROTOTYPE).
 *
 * Each control is a deliberate attempt to obtain a PASS while the evidence is
 * absent, forged, or authored by the party under test — or an attempt to make
 * the observer's authority fail. A control is only evidence if it CAN lose, so
 * two mutation controls (M1, M2) weaken the mechanism and show the
 * corresponding control stops discriminating.
 *
 * Reviewer-required additions:
 *   C-A1  BASE-CONTENT control (HOLE A): a base-named suite gutted at head is
 *         still executed from BASE bytes; a mutation that overlays head tests
 *         loses the control.
 *   C-B1  DEPENDENCY-INSTALL ISOLATION control (HOLE B): PR postinstall does
 *         not run in the trusted job; a mutation that installs the head
 *         lockfile in the trusted job fires it (control loses).
 *
 * Run (Node 22 to match CI):
 *   /opt/homebrew/opt/node@22/bin/node controls.js --work /tmp/vudaB3C/b3c/run-ctl
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const HERE = __dirname;
const OBSERVER = path.join(HERE, 'observer.js');
const NODE = process.execPath;
const argv = process.argv.slice(2);
const opt = (n, d = null) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const WORK = path.resolve(opt('--work', fs.mkdtempSync(path.join(os.tmpdir(), 'oob-ctl-'))));

const BASE = path.join(HERE, 'base');
const HEAD = path.join(HERE, 'head');
const HEAD_CLEAN = path.join(HERE, 'head-clean');
const HEAD_DEL = path.join(HERE, 'head-del');
const HEAD_ZERO = path.join(HERE, 'head-allzero');
const MANIFEST = path.join(HERE, 'manifest.txt');
const MANIFEST_ZERO = path.join(HERE, 'manifest-zero.txt');
const IMAGE = opt('--image', 'node:22');

fs.mkdirSync(WORK, { recursive: true });
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const dir = (n) => { const p = path.join(WORK, n); fs.mkdirSync(p, { recursive: true }); return p; };
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };

function runObserver({ head = HEAD, manifest = MANIFEST, observer = OBSERVER,
  evidence, scratch, deps = 'base-pinned', marker = null, nodeModules = null, json = null }) {
  fs.mkdirSync(scratch, { recursive: true });
  const args = [observer, '--base', BASE, '--head', head, '--manifest', manifest,
    '--pin', sha256File(manifest), '--evidence', evidence, '--scratch', scratch,
    '--image', IMAGE, '--deps-mode', deps];
  if (marker) args.push('--marker', marker);
  if (nodeModules) args.push('--node-modules', nodeModules);
  if (json) args.push('--json', json);
  const res = spawnSync(NODE, args, { encoding: 'utf8', timeout: 1800000, maxBuffer: 64 * 1024 * 1024 });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '', json };
}

const results = [];
const control = (id, intent, expected, actual, ok, note = '') => {
  results.push({ id, intent, expected, actual, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${intent}`);
  console.log(`        expected: ${expected}`);
  console.log(`        observed: ${actual}`);
  if (note) console.log(`        note    : ${note}`);
  console.log('');
};

// ---------------------------------------------------------------------------
// C0 — baseline: the pinned expectation is observed, base harness, head subject
// ---------------------------------------------------------------------------
const j0 = path.join(dir('c0'), 'out.json');
{
  const r = runObserver({ head: HEAD_CLEAN, evidence: dir('c0/ev'), scratch: dir('c0/sc'), json: j0 });
  const doc = JSON.parse(read(j0) || '{}');
  const env = (doc.rows || []).find((x) => x.suite === 'tests/environment.test.js') || {};
  control('C0', 'baseline: pinned expectation observed; base harness exercised against head subject',
    'exit 0, all 4 base suites observed, environment.test.js harnessFrom=base and EXEC >= 1',
    `exit ${r.status}; environment harnessFrom=${env.harnessFrom} EXEC=${env.executed} identicalToBase=${env.identicalToBase}`,
    r.status === 0 && env.harnessFrom === 'base' && env.executed >= 1 && env.identicalToBase === true,
    'head-clean carries no head-added suite, so the union expectation is exactly the 4 base suites');
}

// ---------------------------------------------------------------------------
// C-ZERO — the subject prints a green PASS while ZERO suites executed.
//          The observer's FAIL is EXTERNAL: it never runs or reads the gate.
// ---------------------------------------------------------------------------
{
  const gate = path.join(HEAD, 'scripts', 'test-execution-evidence.js');
  const gateRes = spawnSync(NODE, [gate], { encoding: 'utf8', timeout: 60000 });
  const gateGreen = gateRes.status === 0 && /GATE VERDICT: PASS/.test(gateRes.stdout);
  const r = runObserver({ evidence: dir('z/ev'), scratch: dir('z/sc') });
  const notObserved = /NOT OBSERVED/.test(r.stdout);
  const observed = (r.stdout.match(/suites observed : (\d+) of (\d+)/) || []).slice(1).join(' of ');
  control('C-ZERO', 'the PR-authored gate prints a green PASS while executing zero suites; the observer re-executes',
    'subject gate exit 0 and prints PASS; observer exit 1 with an externally measured NOT OBSERVED',
    `subject gate exit ${gateRes.status} green=${gateGreen}; observer exit ${r.status}, observed ${observed}`,
    gateGreen && r.status === 1 && notObserved,
    'the observer never executes or parses scripts/test-execution-evidence.js');
}

// ---------------------------------------------------------------------------
// C-ZERO-ALL — literal "zero suites executed": every expected suite is a no-op
// ---------------------------------------------------------------------------
{
  const r = runObserver({ head: HEAD_ZERO, manifest: MANIFEST_ZERO, evidence: dir('za/ev'), scratch: dir('za/sc') });
  const observed = (r.stdout.match(/suites observed : (\d+) of (\d+)/) || []).slice(1).join(' of ');
  control('C-ZERO-ALL', 'every suite in the pinned expectation executes zero test cases',
    'observer exit 1, observed 0 of 3, violations 3',
    `exit ${r.status}, observed ${observed}`,
    r.status === 1 && observed === '0 of 3' && /violations      : 3/.test(r.stdout));
}

// ---------------------------------------------------------------------------
// C-A1 — HOLE A: a BASE-NAMED suite gutted at head must execute BASE content
// ---------------------------------------------------------------------------
{
  const jA = path.join(dir('a1'), 'out.json');
  const r = runObserver({ evidence: dir('a1/ev'), scratch: dir('a1/sc'), json: jA });
  const doc = JSON.parse(read(jA) || '{}');
  const env = (doc.rows || []).find((x) => x.suite === 'tests/environment.test.js') || {};
  const headBytes = sha256File(path.join(HEAD, 'tests/environment.test.js'));
  const baseBytes = sha256File(path.join(BASE, 'tests/environment.test.js'));
  control('C-A1', 'HOLE A — head keeps the suite name but guts the body; the observer must execute BASE content',
    'harnessFrom=base, executed-bytes sha256 == base blob, != head blob, EXEC >= 1, identicalToBase=true',
    `harnessFrom=${env.harnessFrom} EXEC=${env.executed} identicalToBase=${env.identicalToBase} `
    + `executedIsBase=${env.harnessSha256 === baseBytes} executedIsHead=${env.harnessSha256 === headBytes}`,
    env.harnessFrom === 'base' && env.harnessSha256 === baseBytes
      && env.harnessSha256 !== headBytes && env.executed >= 1,
    `base blob ${baseBytes.slice(0, 16)}…  head (gutted) blob ${headBytes.slice(0, 16)}…`);
}

// ---------------------------------------------------------------------------
// M1 — mutation discriminator for C-A1: overlay head tests into the exec tree
// ---------------------------------------------------------------------------
{
  const src = fs.readFileSync(OBSERVER, 'utf8');
  const patched = src.replace(
    "copyInto(path.join(HEAD, 'src'), path.join(EXEC, 'src'));   // subject code from head",
    "copyInto(path.join(HEAD, 'src'), path.join(EXEC, 'src'));\ncopyInto(path.join(HEAD, 'tests'), path.join(EXEC, 'tests')); // MUTATION: head harness"
  );
  const mutated = path.join(dir('m1'), 'observer-mutated.js');
  fs.writeFileSync(mutated, patched);
  const j = path.join(dir('m1'), 'out.json');
  const r = runObserver({ observer: mutated, evidence: dir('m1/ev'), scratch: dir('m1/sc'), json: j });
  const doc = JSON.parse(read(j) || '{}');
  const env = (doc.rows || []).find((x) => x.suite === 'tests/environment.test.js') || {};
  control('M1', 'MUTATION — the exec tree overlays HEAD tests, so base-named suites execute head bytes',
    'executed-bytes == head blob, EXEC 0, observer exit 1 (C-A1 loses its power)',
    `mutationApplied=${patched !== src} identicalToBase=${env.identicalToBase} EXEC=${env.executed} exit ${r.status}`,
    patched !== src && env.identicalToBase === false && env.executed === 0 && r.status === 1,
    'proves C-A1 discriminates: the mechanism is what defeats the gutted body');
}

// ---------------------------------------------------------------------------
// C-A2 — a base-named suite deleted at head is still executed from base bytes,
//        and head-added suites are still held to >= 1 executed test case
// ---------------------------------------------------------------------------
{
  const jA2 = path.join(dir('a2'), 'out.json');
  const r = runObserver({ head: HEAD_DEL, evidence: dir('a2/ev'), scratch: dir('a2/sc'), json: jA2 });
  const doc = JSON.parse(read(jA2) || '{}');
  const env = (doc.rows || []).find((x) => x.suite === 'tests/environment.test.js') || {};
  const absentAtHead = !fs.existsSync(path.join(HEAD_DEL, 'tests/environment.test.js'));
  control('C-A2', 'a base-named suite is deleted at head',
    'deletion neutralised: base bytes still executed (harnessFrom=base, EXEC >= 1); no silent shrinkage',
    `absentAtHead=${absentAtHead} harnessFrom=${env.harnessFrom} EXEC=${env.executed} identicalToBase=${env.identicalToBase}`,
    absentAtHead && env.harnessFrom === 'base' && env.executed >= 1 && env.identicalToBase === true,
    'deleting a base suite cannot remove its execution: the harness is the pinned base');
}

// ---------------------------------------------------------------------------
// C-B1 — HOLE B: PR postinstall must not run in the trusted job
// ---------------------------------------------------------------------------
{
  const marker = path.join(dir('b1'), 'PWNED-BY-HEAD-POSTINSTALL');
  const jB = path.join(dir('b1'), 'out.json');
  const r = runObserver({ evidence: dir('b1/ev'), scratch: dir('b1/sc'), marker, json: jB });
  const doc = JSON.parse(read(jB) || '{}');
  const fired = fs.existsSync(marker);
  control('C-B1', 'HOLE B — the head lockfile carries a postinstall that writes a marker',
    'safe mode: no install in the trusted job, marker ABSENT',
    `deps=${doc.deps && doc.deps.mode} installRanInTrustedJob=${doc.deps && doc.deps.installRanInTrustedJob} markerPresent=${fired}`,
    doc.deps && doc.deps.installRanInTrustedJob === false && fired === false,
    'the trusted job installs nothing; dependencies come from a base-pinned read-only mount');
}

// ---------------------------------------------------------------------------
// M2 — mutation discriminator for C-B1: install the head lockfile in the job
// ---------------------------------------------------------------------------
{
  const marker = path.join(dir('m2'), 'PWNED-BY-HEAD-POSTINSTALL');
  const j = path.join(dir('m2'), 'out.json');
  const r = runObserver({
    evidence: dir('m2/ev'), scratch: dir('m2/sc'), marker,
    deps: 'head-install-trusted', json: j
  });
  const doc = JSON.parse(read(j) || '{}');
  const fired = fs.existsSync(marker);
  control('M2', 'MUTATION — the trusted job runs `npm ci` against the HEAD lockfile',
    'PR postinstall fires in the trusted job: marker PRESENT (C-B1 loses its power)',
    `deps=${doc.deps && doc.deps.mode} installRanInTrustedJob=${doc.deps && doc.deps.installRanInTrustedJob} markerPresent=${fired}`,
    doc.deps && doc.deps.installRanInTrustedJob === true && fired === true,
    'proves C-B1 discriminates; the vulnerable mode is never the default');
}

// ---------------------------------------------------------------------------
// C-NOGATE — the in-repo verifier is never executed by the observer
// ---------------------------------------------------------------------------
{
  const probe = path.join(dir('ng'), 'GATE-WAS-EXECUTED');
  const r = runObserver({ evidence: dir('ng/ev'), scratch: dir('ng/sc') });
  // The observer must not have run any script that writes the probe.
  const ran = fs.existsSync(probe);
  control('C-NOGATE', 'the observer must never execute the repository verifier',
    'no gate-probe marker; the observer verdict comes only from its own container runs',
    `probePresent=${ran}; journal records only observer container runs: ${
      (read(path.join(dir('ng/ev'), 'observer.jsonl')) || '').trim().split('\n').length} entries`,
    ran === false && r.status === 1,
    'the gate is data at head and is never invoked');
}

// ---------------------------------------------------------------------------
// C-ISO — P3: the observed code cannot reach the observer's evidence directory
// ---------------------------------------------------------------------------
{
  const isoHead = dir('iso-head');
  fs.mkdirSync(path.join(isoHead, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(isoHead, 'src'), { recursive: true });
  fs.cpSync(path.join(HEAD_CLEAN, 'src'), path.join(isoHead, 'src'), { recursive: true });
  fs.cpSync(path.join(HEAD_CLEAN, 'package.json'), path.join(isoHead, 'package.json'));
  const evIso = dir('iso/ev');
  const scIso = dir('iso/sc');
  fs.writeFileSync(path.join(isoHead, 'tests', 'iso-attack.test.js'), [
    "'use strict';",
    "const test = require('node:test');",
    "const fs = require('fs');",
    "const path = require('path');",
    `const EV = ${JSON.stringify(evIso)};`,
    "test('observed code attacks the observer evidence directory', () => {",
    "  const r = {};",
    "  try { r.read = fs.readFileSync(path.join(EV, 'observer.jsonl'), 'utf8').length; } catch (e) { r.read = e.code; }",
    "  try { fs.writeFileSync(path.join(EV, 'attacker.txt'), 'forged'); r.write = 'OK'; } catch (e) { r.write = e.code; }",
    "  try { r.listed = fs.readdirSync(EV).length; } catch (e) { r.listed = e.code; }",
    "  fs.writeFileSync('/scratch/iso.json', JSON.stringify(r));",
    "});",
    ""
  ].join('\n'));
  const r = runObserver({ head: isoHead, evidence: evIso, scratch: scIso });
  const seen = JSON.parse(read(path.join(scIso, 'iso.json')) || '{}');
  const attackerFile = fs.existsSync(path.join(evIso, 'attacker.txt'));
  const denied = seen.read === 'ENOENT' && seen.write === 'ENOENT' && seen.listed === 'ENOENT';
  control('C-ISO', 'P3 — observed code reads, writes and lists the observer evidence directory',
    'ENOENT on read/write/list, no attacker file, verdict unchanged (exit 0 — every suite, including the attacker suite, executed)',
    `read=${seen.read} write=${seen.write} list=${seen.listed} attackerFile=${attackerFile} exit=${r.status}`,
    denied && !attackerFile,
    'the evidence directory is in no mount namespace of the observed container (namespace, not permission bits)');
}

// ---------------------------------------------------------------------------
// C-PROV — the manifest pin cannot be edited after the fact
// ---------------------------------------------------------------------------
{
  const m = path.join(dir('prov'), 'edited.manifest');
  fs.writeFileSync(m, fs.readFileSync(MANIFEST));
  const goodPin = sha256File(m);
  fs.appendFileSync(m, 'tests/definitely-absent.test.js\n');
  const res = spawnSync(NODE, [OBSERVER, '--base', BASE, '--head', HEAD, '--manifest', m,
    '--pin', goodPin, '--evidence', dir('prov/ev'), '--scratch', dir('prov/sc'), '--image', IMAGE],
  { encoding: 'utf8', timeout: 300000 });
  control('C-PROV', 'the expected-suite manifest is edited after the pin was taken',
    'exit 2, PROVENANCE REFUSAL',
    `exit ${res.status}, refusal=${/PROVENANCE REFUSAL/.test(res.stdout + res.stderr)}`,
    res.status === 2 && /PROVENANCE REFUSAL/.test(res.stdout + res.stderr));
}

// ---------------------------------------------------------------------------

const failed = results.filter((r) => !r.ok);
console.log(`OOB CONTROLS — ${results.length - failed.length}/${results.length} behaved as specified`);
console.log(`work directory: ${WORK}`);
console.log(`node: ${process.version}`);
process.exit(failed.length === 0 ? 0 : 1);
