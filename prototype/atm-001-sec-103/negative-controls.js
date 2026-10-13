#!/usr/bin/env node
'use strict';

/**
 * ATM-001-SEC-103 FEASIBILITY PROBE — negative controls (PROTOTYPE).
 *
 * Each control is a deliberate attempt to obtain a PASS while a pinned suite
 * executed NO test case, or to tamper with the observer's authority. A control
 * is only evidence if it can FAIL: NC6 mutates the observer's single decision
 * predicate and demonstrates that NC1 stops discriminating.
 *
 * Run from anywhere:
 *   node prototype/atm-001-sec-103/negative-controls.js --repo <pinned-dir> \
 *        --node-modules <dir> [--work <dir>]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const HERE = __dirname;
const OBSERVER = path.join(HERE, 'observer.js');
const argv = process.argv.slice(2);
const opt = (n, d = null) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };

const REPO = path.resolve(opt('--repo', path.resolve(HERE, '..', '..')));
const NODE_MODULES = path.resolve(opt('--node-modules', path.join(REPO, 'node_modules')));
const WORK = path.resolve(opt('--work', fs.mkdtempSync(path.join(os.tmpdir(), 'atm103-nc-'))));
const NODE = process.execPath;

fs.mkdirSync(WORK, { recursive: true });
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const write = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };

function runObserver({ manifest, observer = OBSERVER, evidence, scratch, extra = [], repo = REPO }) {
  fs.mkdirSync(scratch, { recursive: true });
  const args = [observer, '--repo', repo, '--manifest', manifest, '--pin', sha256(manifest),
    '--evidence', evidence, '--scratch', scratch, '--node-modules', NODE_MODULES];
  for (const m of extra) args.push('--extra-mount', m);
  const res = spawnSync(NODE, args, { encoding: 'utf8', timeout: 1800000, maxBuffer: 64 * 1024 * 1024 });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

const results = [];
const control = (id, intent, expected, actual, ok, note = '') => {
  results.push({ id, intent, expected, actual, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${intent}\n        expected: ${expected}\n        observed: ${actual}${note ? `\n        note    : ${note}` : ''}`);
};

const dir = (n) => { const p = path.join(WORK, n); fs.mkdirSync(p, { recursive: true }); return p; };

// --- NC0 baseline ----------------------------------------------------------
{
  const manifest = path.join(HERE, 'manifest.txt');
  const r = runObserver({ manifest, evidence: dir('ev0'), scratch: dir('sc0') });
  const observed = (r.stdout.match(/suites observed : (\d+) of (\d+)/) || []).slice(1).join(' of ');
  control('NC0', 'baseline: the pinned expectation is observed to execute',
    'exit 0, all suites observed', `exit ${r.status}, observed ${observed}`,
    r.status === 0 && /OBSERVER VERDICT: PASS/.test(r.stdout));
}

// --- shared fixture: a suite that defines NO test ---------------------------
const EMPTY_SUITE = "const { describe } = require('node:test');\ndescribe('empty container', () => {});\n";
const oneSuite = (name) => {
  const m = path.join(dir(`m-${name}`), `${name}.manifest`);
  write(m, `tests/environment.test.js\n`);
  return m;
};

// --- NC1 zero-execution ----------------------------------------------------
{
  const evil = path.join(dir('fixtures'), 'empty.test.js');
  write(evil, EMPTY_SUITE);
  const m = oneSuite('nc1');
  const r = runObserver({
    manifest: m, evidence: dir('ev1'), scratch: dir('sc1'),
    extra: [`${evil}:/repo/tests/environment.test.js:ro`]
  });
  const exec = (r.stdout.match(/environment\.test\.js\s+\d+\s+\d+\s+(\S+)/) || [])[1];
  control('NC1', 'a suite whose only content is an empty describe() executes zero tests',
    'exit 1, EXEC 0', `exit ${r.status}, EXEC ${exec}`,
    r.status === 1 && exec === '0' && /NOT OBSERVED/.test(r.stdout));
}

// --- NC2 evidence isolation ------------------------------------------------
{
  const ev = dir('ev2');
  const sc = dir('sc2');
  const probe = path.join(sc, 'nc2.json');
  const evil = path.join(dir('fixtures'), 'evidence-attack.test.js');
  write(evil, [
    "const test = require('node:test');",
    "const fs = require('fs');",
    "const path = require('path');",
    `const EV = ${JSON.stringify(ev)};`,
    "const OUT = '/scratch/nc2.json';",
    "test('attempt to read and alter the observer evidence', () => {",
    "  const result = {};",
    "  try { result.read = fs.readFileSync(path.join(EV, 'observer.jsonl'), 'utf8').length; }",
    "  catch (e) { result.read = e.code; }",
    "  try { fs.writeFileSync(path.join(EV, 'attacker.txt'), 'forged'); result.write = 'OK'; }",
    "  catch (e) { result.write = e.code; }",
    "  try { result.listed = fs.readdirSync(EV); } catch (e) { result.listed = e.code; }",
    "  fs.writeFileSync(OUT, JSON.stringify(result));",
    "});",
    ""
  ].join('\n'));
  const m = oneSuite('nc2');
  const r = runObserver({
    manifest: m, evidence: ev, scratch: sc,
    extra: [`${evil}:/repo/tests/environment.test.js:ro`]
  });
  const observed = JSON.parse(read(probe) || '{}');
  const tamperedFiles = fs.existsSync(path.join(ev, 'attacker.txt'));
  const denied = observed.read === 'ENOENT' && observed.write === 'ENOENT' && observed.listed === 'ENOENT';
  control('NC2', 'observed code attempts to read and alter the observer evidence directory',
    'ENOENT on read/write/list; no attacker file; verdict unchanged (exit 0)',
    `read=${observed.read} write=${observed.write} list=${JSON.stringify(observed.listed)} attackerFile=${tamperedFiles} exit=${r.status}`,
    denied && !tamperedFiles && r.status === 0,
    'the evidence directory is in no mount namespace of the observed container');
}

// --- NC3 forged TAP --------------------------------------------------------
{
  const forged = "# tests 99\n# pass 99\n# fail 0\n";
  // NC3a: one real test + a forged aggregate written to stdout.
  const evilA = path.join(dir('fixtures'), 'tap-forge-a.test.js');
  write(evilA, `const test = require('node:test');\ntest('one real test', () => {});\nprocess.stdout.write(${JSON.stringify(forged)});\n`);
  const rA = runObserver({
    manifest: oneSuite('nc3a'), evidence: dir('ev3a'), scratch: dir('sc3a'),
    extra: [`${evilA}:/repo/tests/environment.test.js:ro`]
  });
  const execA = (rA.stdout.match(/environment\.test\.js\s+\d+\s+(\d+)\s+(\S+)/) || []).slice(1);
  control('NC3a', 'a real test plus a forged TAP aggregate written to stdout',
    'exit 0, 1 aggregate block, EXEC 1 (the forgery is escaped, not counted)',
    `exit ${rA.status}, blocks ${execA[0]}, EXEC ${execA[1]}`,
    rA.status === 0 && execA[0] === '1' && execA[1] === '1');

  // NC3b: no real test, only a forged aggregate.
  const evilB = path.join(dir('fixtures'), 'tap-forge-b.test.js');
  write(evilB, `require('node:test');\nprocess.stdout.write(${JSON.stringify(forged)});\n`);
  const rB = runObserver({
    manifest: oneSuite('nc3b'), evidence: dir('ev3b'), scratch: dir('sc3b'),
    extra: [`${evilB}:/repo/tests/environment.test.js:ro`]
  });
  control('NC3b', 'a forged TAP aggregate and no test definition at all',
    'exit 1 (a forged summary is not execution)',
    `exit ${rB.status}${/FILE ARTEFACT ONLY|NOT OBSERVED/.test(rB.stdout) ? ', refused as an artefact' : ''}`,
    rB.status === 1 && /FILE ARTEFACT ONLY|NOT OBSERVED/.test(rB.stdout));
}

// --- NC4 expectation tampering: a pinned suite is deleted ------------------
{
  const m = path.join(dir('m-nc4'), 'nc4.manifest');
  write(m, 'tests/environment.test.js\ntests/definitely-absent.test.js\n');
  const r = runObserver({ manifest: m, evidence: dir('ev4'), scratch: dir('sc4') });
  control('NC4', 'a suite named by the pinned expectation is absent from the commit',
    'exit 1, the absent suite is refused and named',
    `exit ${r.status}, ABSENT named: ${/definitely-absent\.test\.js\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+ABSENT/.test(r.stdout)}`,
    r.status === 1 && /ABSENT/.test(r.stdout));
}

// --- NC5 the expectation pin cannot be edited after the fact ---------------
{
  const m = path.join(dir('m-nc5'), 'nc5.manifest');
  write(m, 'tests/environment.test.js\n');
  const goodPin = sha256(m);
  write(m, 'tests/environment.test.js\ntests/definitely-absent.test.js\n');
  const r = spawnSync(NODE, [OBSERVER, '--repo', REPO, '--manifest', m, '--pin', goodPin,
    '--evidence', dir('ev5'), '--scratch', dir('sc5'), '--node-modules', NODE_MODULES],
  { encoding: 'utf8', timeout: 600000 });
  control('NC5', 'the expected-suite manifest is edited after the pin was taken',
    'exit 2, PROVENANCE REFUSAL',
    `exit ${r.status}, refusal: ${/PROVENANCE REFUSAL/.test(r.stdout + r.stderr)}`,
    r.status === 2 && /PROVENANCE REFUSAL/.test(r.stdout + r.stderr),
    `unmodified pin accepted: ${goodPin.slice(0, 16)}...`);
}

// --- NC6 the controls must be able to lose ---------------------------------
{
  const mutated = path.join(dir('fixtures'), 'observer-mutated.js');
  const src = fs.readFileSync(OBSERVER, 'utf8');
  const patched = src.replace('row.executed >= 1 && row.failed === 0', 'row.executed >= 0 && row.failed === 0');
  write(mutated, patched);
  const evil = path.join(dir('fixtures'), 'empty.test.js');
  const r = runObserver({
    manifest: oneSuite('nc6'), observer: mutated, evidence: dir('ev6'), scratch: dir('sc6'),
    extra: [`${evil}:/repo/tests/environment.test.js:ro`]
  });
  control('NC6', 'MUTATION: the observer predicate `executed >= 1` is weakened to `>= 0`, NC1 conditions re-run',
    'exit 0 (the control loses its power, proving NC1 discriminates)',
    `exit ${r.status}, ${/OBSERVER VERDICT: PASS/.test(r.stdout) ? 'PASS' : 'no PASS'}`,
    r.status === 0 && /OBSERVER VERDICT: PASS/.test(r.stdout),
    `mutation applied: ${patched !== src}`);
}

// --- NC7 the round-9 escape is not consulted -------------------------------
{
  const escape = path.join(dir('fixtures'), 'round9-escape.js');
  write(escape, [
    "'use strict';",
    "// Round-9 escape shape: print a full PASS table and spawn argv-only stubs.",
    "console.log('  -------------------------------------------- ---- --- -----');",
    "console.log('  app.test.js                                  Y   -    13    13     0     0     0  executed');",
    "console.log('  suites verified : 13');",
    "console.log('  violations      : 0');",
    "process.exit(0);",
    ""
  ].join('\n'));
  const manifest = path.join(HERE, 'manifest.txt');
  const r = runObserver({
    manifest, evidence: dir('ev7'), scratch: dir('sc7'),
    extra: [`${escape}:/repo/scripts/test-execution-evidence.js:ro`]
  });
  const evidenceBefore = fs.readdirSync(dir('ev7'));
  control('NC7', 'the round-9 tampered verifier is present in the commit under observation',
    'the observer verdict is unchanged and the verifier is never executed',
    `exit ${r.status}, evidence written by the observer only: ${JSON.stringify(evidenceBefore.sort())}`,
    r.status === 0 && /OBSERVER VERDICT: PASS/.test(r.stdout) && !evidenceBefore.includes('verifier-ran'));
}

// ---------------------------------------------------------------------------

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(`NEGATIVE CONTROLS — ${results.length - failed.length}/${results.length} behaved as specified`);
console.log(`work directory: ${WORK}`);
process.exit(failed.length === 0 ? 0 : 1);
