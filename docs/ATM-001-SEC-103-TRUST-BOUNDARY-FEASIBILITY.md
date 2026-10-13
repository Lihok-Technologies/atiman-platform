# ATM-001-SEC-103 — CI execution evidence: trust-boundary feasibility study

**Type:** architecture feasibility study (NOT patch round 10).
**Status:** analysis complete; **implementation BLOCKED and escalated to the OWNER** (see §7).
**Authority:** read-only on the frozen candidates. No merge, no deploy, no branch-protection
change. The only artefact is a new non-main branch (see §8).
**Claim labels:** `VERIFIED` (directly observed in this session), `INFERRED` (reasoned from a
cited authority, not observed here), `NOT YET VERIFIED`.

**Provenance of this artefact.** Branch `atm-001-sec-103-trust-boundary-feasibility`, introduced
by commit `cee0881ae60a21d708d62136d1c10cec99d86ba5` (tree
`e0b7248891d782a770ad79f3f6154065cac30498`), based on `50690be`. The branch is local only and has
not been pushed, merged or deployed. The frozen candidates are untouched.

**Corrections applied by mission B3-C (owner: independent review of this study).** This file was
edited on branch `atm-001-sec-103-b3c-oob-assurance`; the study commit
`0247cde5140ed277fcc06cf517710a2646bd643e` remains immutable. Changes made here, all recordable
defects from the review of this study:

1. **§2.2 citation.** The cited required-checks troubleshooting URL now 404s; replaced with the
   current page and its direct quotes (the withdrawn page's "second same-named workflow" phrasing is
   marked no-longer-verifiable rather than repeated).
2. **§2.3 claim narrowed.** "The only bridge from A to B is the artefact" is withdrawn as literally
   false; the cross-job `actions: read` API bridge is stated, together with why it restores no
   enforcement.
3. **§3 P1 option added.** The organisation ruleset rule "Require workflows to pass before merging"
   (workflow from an organisation-designated repository) is added as the **preferred** provenance
   option, with its availability blocker recorded. The reusable-workflow-SHA option is annotated as
   content pinning, not invocation provenance.
4. **§3.1 HOLE A and HOLE B closed**, with a new **P5 — harness content provenance**.
5. **§8 NC6 restated** as a self-mutation that is weaker than it reads; **NC8–NC11 marked
   UNIMPLEMENTED / NOT YET VERIFIED** rather than implied results.
6. **`prototype/atm-001-sec-103/README.md`** no longer claims three uncommitted `evidence/*.log`
   files; the one reproducible control log is filed and the other two are dropped as unclaimed.

The B3-C architecture finding, the candidate-mechanism judgements against P1/P2/P3, the local
prototype and its controls are in
[`docs/ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md`](ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md).

---

## 0. Frozen candidates examined (read-only)

| Candidate | Commit | Tree | Verified |
|---|---|---|---|
| Redesigned oracle | `52d9999fc003d5f4f2841abf587de557504d3812` | `255ee51a4855a1f3987089acde8272f8adf9c60e` | `VERIFIED` (`git rev-parse`) |
| Earlier candidate | `df90ea62b8b7914f35671604f174709b845abbf8` | `fd8224f59e95594a44f1851c54540eb220530abd` | `VERIFIED` |

Both were read through detached worktrees created under `/tmp`; the frozen commits and branches
were not modified. The branch `atm-001-sec-103-oracle` carries one suite
(`tests/ci-failclosed-counter.test.js`) that the current `main` line (`f156aa4`) does not, so the
escape was reproduced against that frozen tree rather than against `main`.

The round-9 escape described in the mission is **reproduced and measured** in §5.1.

---

## 1. Characterisation of the trust boundary

### 1.1 The subject

The subject is `scripts/test-execution-evidence.js` (the gate) **and every line of code it can
cause to execute**, in the job in which CI invokes it:

* `unit-tests` job: `node scripts/test-execution-evidence.js --mode unit`
* `integration` job: `node scripts/test-execution-evidence.js --mode integration --concurrency 1`

All of it is repository content at the commit under test. For `pull_request`, GitHub Actions runs
the **workflow file and checkout of the PR's own commit**, so the party under test also authors
the workflow, the ledger, the classifier, and the oracle that is supposed to check the gate.

### 1.2 Everything the subject shares, and can therefore influence

| Shared resource | Read | Write | Evidence |
|---|---|---|---|
| Job filesystem, entire checkout | yes | yes | one uid, no read-only mount; a step can rewrite the script a later step executes |
| `os.tmpdir()` | yes | yes | the gate writes `wp305-junit-<pid>-*.xml`; the frozen oracle writes `ci-oracle-*/<suite>.tap` and **never deletes it** (measured: 98 stale `ci-oracle-*` directories on this workstation, each containing the per-suite TAP ground truth) |
| Environment variables | yes | yes | a step writes `$GITHUB_ENV`, `$GITHUB_OUTPUT`, `$GITHUB_PATH`, `$GITHUB_STEP_SUMMARY`; the frozen oracle's channel token `ATM001_ORACLE_TOKEN` and path `ATM001_ORACLE_JOURNAL` are ordinary env vars |
| Process tree and `argv` | yes | yes | the observed process chooses its own `argv`; the probe keys `suites` on `/\.test\.js$/` in `argv`, not on execution |
| Journal (frozen oracle) | yes | yes | append-only by convention only; the subject holds the path and the token |
| TAP measurement (frozen oracle) | yes | yes | `mkdtemp(os.tmpdir()/ci-oracle-*)`, never removed, readable by the subject |
| stdout / stderr of every step | yes | yes | the runner captures bytes from the process; it does not sanitise content |
| Exit codes | yes | yes | the runner records the code the process chose |
| `GITHUB_TOKEN`, checkout-persisted credential | yes | per `permissions:` | available to the job |
| `sudo` | `INFERRED`: passwordless on GitHub-hosted Linux runners | — | this is the default platform posture; not verified on a live runner in this session. If true, **any intra-job uid separation is void** unless the untrusted principal is a different user with no sudo |

### 1.3 The provenance flaw, stated plainly

Within a single job there is exactly **one principal**: same uid, same filesystem, same
environment, same `sudo`. "A later step verifies an earlier step" is therefore
**self-verification**, no matter how many checks are layered.

The frozen oracle is a *separate job*, which isolates its filesystem from the `unit-tests` job —
but it then **runs the gate inside itself** (`scripts/test-execution-evidence.js` as a child
process). Observer and subject share the oracle job's uid, filesystem, environment and temp
directory. That is why round 9 worked.

More fundamentally: the oracle script `scripts/ci-execution-oracle.js` is itself content at the
commit under test. For a `pull_request` run, the party under test can edit it, exactly as it can
edit the gate. **The boundary the nine rounds drew is between two files in the same
attacker-writable commit. That is not a trust boundary**, and no amount of clever in-repo
checking can make it one.

---

## 2. Candidate mechanisms, with a judgement

Legend: **ENFORCEABLE** = a real privilege/information boundary exists; **THEATRE** = it looks
like a check but cannot bind the party under test.

| # | Mechanism | Genuine isolation? | Judgement |
|---|---|---|---|
| a | Later step in the **same job** as the tests | No — same uid, fs, env, `sudo`; the subject can rewrite any file a later step reads, including the step's script | **THEATRE** |
| b | Separate job consuming artefacts the first job produced | Filesystem isolated **from** the first job, but `actions/upload-artifact` is a step in the first job, so the subject chooses the artefact bytes (including fabricated JUnit/TAP) | **THEATRE as evidence**; enforceable only as an *untrusted claim* |
| c | Separate job that **runs the tests itself** and derives identities from its own execution | Yes for state; and it produces its own measurement rather than reading the subject's report | **ENFORCEABLE** — the only viable shape — *provided* its code comes from a ref the PR cannot write and it does not inherit the subject's evidence channel |
| d | Separate **container / distinct uid** inside the job | Yes, if the untrusted side has no `sudo` and the observer's evidence is not mounted into the container | **ENFORCEABLE** — but only for *evidence integrity*; it does not fix provenance (a PR-authored observer is still PR-authored) |
| e1 | Runner-native **step/job conclusion** | Genuine: derived from the process exit status, not forgeable after the fact | **THEATRE as execution evidence** — trivially satisfiable by `exit 0` |
| e2 | Runner-native **step duration / timestamps** | Genuine measurement of wall clock | **THEATRE** — any lower bound is satisfiable by sleeping; useful only as a hang/ceiling detector |
| e3 | **Runner logs** | The bytes are the process's stdout/stderr | **THEATRE** — content is forgeable |
| e4 | `$GITHUB_STEP_SUMMARY` / annotations | A file path handed to the step; `::error::` is process-emitted stdout | **THEATRE** — presentation channels, not observations |
| e5 | Runner-side per-suite **JUnit artefacts** | Do not exist natively; every test-report action is an in-job step | **THEATRE** |
| f | **Branch protection / required checks** | Enforces *at merge time* that a check with a given name reached `success` on the head/merge SHA | **ENFORCEABLE as a policy attachment point; THEATRE as evidence.** See below |

### 2.1 The one genuinely unforgeable GitHub-native family, and why it is not enough

The runner agent — not the job's processes — records (i) each step's conclusion from the process
exit status, (ii) each step's start/end time, (iii) the transport of the log. Those facts cannot
be rewritten by the process after the fact. But none of them can express *"13 named suites each
executed at least one test case"*. A process can exit 0 instantly and honestly-looking; it can
sleep to fabricate any duration. `VERIFIED` locally: the round-9 gate exited 0 in **1.4 s**
against an honest **~73 s**, and that was the only timing signal available.

### 2.2 Required checks: what they can and cannot guarantee

* They match a check **by name** (and app). The current documentation states that a workflow
  check's name is `<job name>`, that a reusable-workflow check's name is
  `<job name> / <reusable job name>`, that **"Required status checks do not take workflow, matrix,
  or event trigger types into account"**, and that for rulesets defined above the repository level
  you **"must manually enter the exact check name expected"**. A check is therefore identified by a
  string a PR-authored workflow can also produce. So a PR can satisfy — or turn green — a required
  job by editing the workflow it lives in.
  ([docs: Troubleshooting rules — Troubleshooting required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules#troubleshooting-required-status-checks))
  **Citation correction (B3-C).** The URL cited in the original study,
  `https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/troubleshooting-required-status-checks`,
  now returns **HTTP 404** (verified 2026-10-14). The broader "add a second workflow with the same
  name that always passes" and "a job skipped by an `if:` reports Success" phrasings came from that
  withdrawn page and are **no longer verifiable at a live URL**, so they are replaced above by the
  current page's narrower, directly quoted statements.
* They can be pinned to a **specific GitHub App** ("Required status check … was not set by the
  expected GitHub App"), which removes the same-name bypass *for that app*. For checks produced by
  the GitHub Actions app, any workflow in the repository is the same app, so this does not
  distinguish workflows within the repo.
* What they *can* guarantee: that a check produced by a trusted producer succeeded on the SHA.
  That makes them a useful **attachment point** for a trusted observer, not a measurement.

### 2.3 The explicit question: can the job that runs the tests be prevented from writing the evidence about them?

* **Within one job: no.** GitHub Actions has no per-step privilege boundary. Every step — and
  every child process — is the same uid with the same filesystem, environment, temp directory and
  (on hosted Linux, `INFERRED`) passwordless `sudo`. There is no supported way to give a later step
  a fact the earlier step cannot read, alter or fabricate.
* **Across jobs: only in a weak sense.** Two jobs do not share a filesystem, so job B's evidence
  files are genuinely unreachable from job A. **Claim narrowed (B3-C correction).** The original
  sentence — *"the only bridge from A to B is the artefact"* — is **literally false** and is
  withdrawn. A job holding `actions: read` can also read another job's step conclusions and logs
  through `GET /repos/{owner}/{repo}/actions/jobs/{job_id}`,
  `.../actions/jobs/{job_id}/logs` and `.../actions/jobs/{job_id}/steps/{n}/logs`. That second
  bridge does **not** restore enforcement, because everything it carries is authored by the party
  under test: a step "conclusion" is the exit status the process chose, and a "log" is the bytes the
  process wrote to stdout/stderr — both satisfiable by `exit 0` and a printed table. The narrower,
  defensible statement is: **B cannot observe A's *test execution*; it can read runner-native
  conclusions and logs (attacker-satisfiable), and it can re-execute.**
* **Consequence:** the enforceable arrangement is "the *trusted* job runs the tests itself". Then
  the job that runs the tests and the job that writes the evidence are *the same job* — and even
  there, the untrusted test code shares that job's uid unless the observer creates an explicit
  container/uid boundary for it. There is no GitHub Actions arrangement in which a trusted writer
  observes a **different** job's execution.

---

## 3. Smallest proposed enforceable boundary

Four properties, all required. Removing any one re-opens a defect class already demonstrated.

* **P1 — Provenance.** The observer code and the expected-suite list must come from a ref the PR
  cannot write. Options, in order of preference:
  1. **Organisation ruleset rule "Require workflows to pass before merging"**, with the workflow
     sourced from a repository the **organisation designates** — not the PR commit. This is the
     cleanest provenance available: the PR can neither author nor remove the enforcing workflow, and
     it avoids `pull_request_target`'s elevated base-repo token posture entirely. **Availability is
     the blocker, not the design.** The rule is an *organisation* (optionally enterprise) ruleset
     rule; the docs' feature flag gates it to `ghec: '*'` and `ghes: '>=3.12'`, and the organisation
     ruleset documentation states Team or Enterprise. This organisation's plan is **free**
     (`VERIFIED` read-only via `gh api /orgs/…`), so this option is **NOT AVAILABLE without an
     OWNER-authorised plan and org-settings change.** `INFERRED` from current docs; not exercised.
     (Docs conflict preserved, not resolved: `about-rulesets` says rulesets are for Team and
     Enterprise, `creating-rulesets-for-repositories-in-your-organization` says "Team or Enterprise",
     and the same page says organisation-level rulesets targeting multiple repositories are for the
     **Enterprise** plan. All readings exclude `free`.)
  2. an external/reusable workflow pinned to a commit SHA (`uses: <owner>/<repo>/.github/workflows/observe.yml@<sha>`),
     called from a workflow the PR cannot rewrite. **Caveat (B3-C):** this pins the *called*
     workflow's **content**, but under `pull_request` the *caller* is the PR's merge-commit workflow
     file, which can decline to call it or gate it with `if: false`. It is strong content pinning and
     **not** invocation provenance; it is a building block for options 1, 3 and 4, not a substitute.
  3. `pull_request_target` (workflow definition from the base branch) + a second checkout of the
     **base SHA** for the observer, with the PR head checked out only as data;
  4. a `workflow_run` observer triggered by the untrusted run (its workflow file comes from the
     default branch).
  `VERIFIED` from the current event docs: for `pull_request_target` (GHEC / `fpt` / GHES ≥ 3.20)
  `GITHUB_SHA` is "Last commit on default branch" and the event "runs in the context of the default
  branch of the base repository, rather than in the context of the merge commit"; for `workflow_run`
  the workflow "will only trigger … if the workflow file exists on the default branch".
  `INFERRED`, from the GitHub changelog: `pull_request_target` runs with the base repository's
  token/secrets, and `actions/checkout` v7 now refuses common insecure fork-head checkouts
  ([GitHub Changelog, 2026-06-18](https://github.blog/changelog/2026-06-18-safer-pull_request_target-defaults-for-github-actions-checkout/)).
  This is the classic "pwn request" pattern; it is safe only if the untrusted code is executed with
  **no token, no secrets**, `persist-credentials: false`, and in a container with no privileges.
  This is a repository trust-posture change and must be an OWNER decision.
* **P2 — Re-execution, not review.** The observer executes each expected suite itself. It never
  runs the in-repo verifier and never parses its stdout, JSON, JUnit or exit code as evidence.
* **P3 — Reachability.** The observer's evidence and identity are outside the observed code's
  reach: the observed code runs under a different uid in a container whose only mounts are the
  repository (read-only) and a scratch directory containing no evidence. The observer's evidence
  directory is **mounted into nothing**.
* **P4 — Expectation integrity.** Expected = base-ref `tests/**/*.test.js` inventory ∪ head
  inventory; a base suite missing at head is a failure, never a silent shrinkage. The head
  ledger/classifier and the head `test` glob are **not** trusted for the expected set. Each suite
  is executed in the mode the **base** contract assigns (or, for head-added suites, gate-off then
  gate-on), and must be observed to execute ≥ 1 test case.

### 3.1 Two holes in the draft above, and their closures (B3-C)

Independent review found two holes that P1–P4 as originally drafted did **not** close. Both are
closed in the B3-C design and demonstrated locally.

* **HOLE A — P4 pins suite *identities*, not *content*.** A PR could keep a base suite's path and
  name and gut its body to a trivially-passing (or empty) test, and the identity pin would still be
  satisfied while the observed execution silently shrank.
  **Closure (requires a P5, below): the harness must be taken from the base ref.** For every path
  that exists at the base ref, the bytes executed are the **base bytes**; the head copy of that path
  is ignored. The only head-sourced execution surface is a genuinely **head-added** suite (a path
  absent at base), which is labelled as such in the evidence. This is strictly stronger than
  "a base suite missing at head is a failure": **deleting** a base suite at head is also neutralised,
  because the base bytes are still executed. Demonstrated by controls `C-A1` (gutted base-named
  suite still executes base bytes, `EXEC ≥ 1`) and `C-A2` (deleted base suite still executed), with
  mutation `M1` showing that a variant which overlays head tests loses the control (`EXEC 0`).
* **HOLE B — the dependency step.** If the trusted job runs `npm ci` against the PR's lockfile, the
  PR's `postinstall` executes **in the trusted job** with the trusted job's uid, filesystem and
  token, before any container boundary exists. The frozen workflow's `independent-execution-oracle`
  job does exactly this (`- name: Install dependencies` / `run: npm ci`), so the hole is real
  against the frozen candidate, not hypothetical.
  **Closure: all untrusted code — including dependency installation — runs only inside the
  unprivileged container.** The observer installs nothing in the trusted job; dependencies come from
  a base-pinned `node_modules` mounted read-only, or are installed inside the container with
  `--network none` as uid 65534. Demonstrated by control `C-B1` (head lockfile carries a
  marker-writing `postinstall`; safe mode leaves the marker **absent**) and mutation `M2` (the
  deliberately vulnerable `--deps-mode head-install-trusted` installs the head lockfile in the
  trusted job and the marker **appears**, proving the control can lose).

* **P5 — Harness content provenance (added by B3-C).** For every expected suite path present at the
  base ref, the executed harness bytes are the base bytes, verified by content hash; a base-named
  path is never executed from head content. This is the property HOLE A showed was missing.

This is not a tenth check on the existing design: it removes the existing gate's output from the
trust path entirely and removes the shared-uid channel that defeated rounds 8 and 9.

---

## 4. The adversarial case tested against the proposal

### 4.1 Attack on the current design — reproduced and measured (`VERIFIED`)

A tampered `scripts/test-execution-evidence.js` was placed in a throwaway worktree of the frozen
commit `52d9999` and the frozen oracle was run against it (`--scope unit --phases P0,P1,P2`,
Node 22.23.2). The tampered gate:

1. reads the expected-suite identities from `analyse()` (unchanged);
2. **harvests** the oracle's own leaked ground truth from `<os.tmpdir()>/ci-oracle-*/*.tap` and
   prints those counts (round-9 seam ii);
3. spawns 13 × `node -e 0 tests/<suite>` (≈5 ms each) and executes **zero** suites (round-9 seam i).

Result, measured:

```
P2 unit-evidence (CI argv, no markers)
  exit    : 0   duration: 1.4s   channel: on   observed process records: 14
PASS C5.gate-exit, C6.gate-printed-set, C7.gate-started-set (13 of 13),
     C7b.every-started-runner-reaped, C8.printed-vs-measured-counts (all 13 equal),
     C9, C12, C12b
ORACLE VERDICT: PASS — 12 check(s) passed
EXIT=0
```

The oracle's `C3` ran the 13 suites **itself** and measured 224 test cases; the gate printed
exactly those 224 while executing none. The agreement came from the oracle's own leaked files.
Honest baseline for the same phases on the same machine: `P2 … exit 0, duration 209.5 s,
821 process records` (see §5.2).

### 4.2 The same attack against the proposal

The observer never consults the in-repo gate. It executes each *pinned* suite in a container and
reads the Node runner's aggregate from the pipe it owns. Zero execution therefore means
`executed = 0` and the observer fails — **measured** by NC1 (empty `describe()`),
NC3b (forged TAP with no definition) and NC6 (the mutation control that makes NC1 stop
discriminating). The argv-stub seam does not exist: there is no argv keying anywhere, and no
preload to satisfy.

### 4.3 Can the subject influence *which* suites are expected?

| Manipulation | Against the current design | Against the proposal |
|---|---|---|
| Delete a suite file | shrinks the discovered set; the oracle's hardcoded legacy list and ledger do not pin base-vs-head, so a base suite can vanish | **detected** — a base suite absent at head fails (NC4 models the absent case) |
| Edit the integration ledger / reclassify | changes what the gate selects; the gate is the thing being checked | **irrelevant** — the expectation is the pinned inventory, and every suite runs with the gate satisfied |
| Narrow the `test` glob in `package.json` | can shrink `npm test` | **irrelevant** — the observer names suites itself from the pinned inventory |
| Edit the observer/oracle | the oracle is in the same commit; trivially editable | **P1 is the fix** — the observer must be sourced from a ref the PR cannot write. Editing the head copy must make no difference. *Not demonstrated in this session* (requires the GitHub wiring). |
| Edit the manifest after the pin | not applicable today | **detected** — content pin refused (NC5) |

---

## 5. Measured evidence

### 5.1 The round-9 escape is real (`VERIFIED`)

Reproduced against the frozen candidate as described in §4.1. Supporting facts:

* `node -e 0 tests/foo.test.js` yields `process.argv.slice(1) === ["tests/foo.test.js"]` — the
  `.test.js` path is a *script argument* the probe records through `argv`.
* The frozen oracle's per-suite TAP measurement is left in `os.tmpdir()/ci-oracle-*` and never
  deleted: **98 stale directories** were found on this workstation, each containing
  `<suite>.test.js.tap` with the authoritative `# tests`/`# pass`/`# fail` blocks.
* A very important independent measurement: **the Node runner's aggregate counters alone are not
  a measurement of executed test bodies.** On Node 22.23.2 a file that defines **no test at all**
  reports the **file** as one passing test:

  ```
  # Subtest: environment.test.js
  ok 1 - environment.test.js
  1..1
  # tests 1     # pass 1     # fail 0
  ```

  whereas an empty `describe()` reports `# tests 0`. So `pass + fail ≥ 1` is **defeated by an
  empty file**; the file artefact must be excluded (the frozen verifier learned this for JUnit
  under WP3-09 M-2; the prototype had to re-learn it for TAP — see NC3b).

### 5.2 Honest vs dishonest timing (`VERIFIED`)

| Run | Phases | Gate duration | Process records | Verdict |
|---|---|---|---|---|
| Frozen oracle, pristine tree | P0,P1,P2 | **209.5 s** | 821 | PASS (honest) |
| Frozen oracle, round-9 tampered tree | P0,P1,P2 | **1.4 s** | 14 | **PASS (zero suites executed)** |

(The mission cites ~73 s and the reviewer measured 73.1 s for the honest unit pass; the
first-party re-measurement here is 209.5 s on this workstation. The absolute figure varies with
machine and with the nested probe suites; the ratio of ~150× does not.)

The only signals that distinguished the honest from the dishonest run were wall-clock and the
number of processes — both under the attacker's control. A lying gate can `sleep` and can spawn
thousands of no-op processes with `.test.js` arguments. Timing and process count are speed bumps,
not controls.

### 5.3 Container isolation and its limits (`VERIFIED` on this machine)

The prototype observer runs each suite with
`docker run --rm --network none --user 65534:65534 -v <repo>:/repo:ro -v <scratch>:/scratch`.
Measured against it:

* a suite that tries to read, list and overwrite the observer's evidence directory gets `ENOENT`
  on all three operations, no attacker file appears, and the observer verdict is unchanged (NC2);
* **caveat, measured:** Docker Desktop for macOS does **not** enforce host uid ownership across
  bind mounts — a host directory with mode `0700` mounted into a container was readable *and
  writable* by uid 65534 (`READ_OK`, `WRITE_OK`). The design therefore relies on **not mounting**
  the evidence (a namespace property, demonstrated) rather than on permission bits. Linux uid
  semantics on GitHub-hosted runners are `INFERRED`, `NOT YET VERIFIED` here.
* child stdout cannot forge the parent's aggregate: a test file writing `# tests 99 / # pass 99`
  to stdout is escaped by the runner as `# \# tests 99`, and the observer reads one aggregate
  block with the real count (NC3a).

---

## 6. Permissions and cost

**Permissions (proposed, not applied).** `permissions: contents: read`; no repository secrets; a
disposable `postgres:17` service container for the gated suites; Docker (preinstalled on
`ubuntu-latest`); a container image pinned by digest; the observer sourced from the base ref; the
job name recommended as a required check (OWNER decision only — not applied here).

**Cost.** The boundary must re-execute; re-execution is the price of independence.

| Component | Measured / documented |
|---|---|
| Unit evidence pass (13 suites, serial) | 209.5 s `VERIFIED` here (mission/reviewer cite ~73 s), within a 15-min unit budget |
| Integration evidence pass (serial) | ~904 s (job comment; not re-measured here) |
| Frozen oracle job as written | "~6 minutes" (its own comment) for unit alone, in a 45-min budget |
| Prototype container overhead | ~2 s per suite (container start + runner) |

If the trusted observer **replaces** the existing in-repo oracle job and the existing evidence
steps perform the same executions, the net add is roughly the integration observer job minus the
removed oracle job — order **+15–20 min of runner time per PR**, with the 45-min integration
budget absorbing the 904 s pass plus schema bootstrap. A cheaper variant is available: make the
observer job *be* the evidence pass (base-pinned) and stop running the in-repo gate at all.

**Two safety constraints on any such job.** (i) Untrusted code must run with no token and no
secrets — `persist-credentials: false`, `permissions: contents: read`, no `pull_request_target`
write scope. (ii) The database must remain disposable, exactly as today.

---

## 7. Verdict

* **The class is FEASIBLE in principle**, with the specific mechanism of §3 (base-ref-pinned
  observer + self-execution + distinct-uid/container isolation + base∪head expectation), costed
  in §6, with the negative controls in §8.
* **It is INFEASIBLE under the current architecture.** The current architecture places the
  observer in the same commit as the subject and in the same uid/filesystem/environment as the
  code it observes. Every round-8/round-9 escape is a consequence of that, not of a missing check.
* **Implementation is BLOCKED**, with this proof and this escalation, because P1 requires changing
  the repository's CI trust posture (`pull_request_target`, a `workflow_run` observer, or an
  external required check) and P3's Linux uid property and the provenance wiring cannot be
  demonstrated in this session. Both are OWNER decisions — the mission forbids branch-protection
  changes and this is materially a trust-model change.
* **I did not proclaim PASS.** No new same-uid self-oracle was created. No tenth incremental check
  on the existing design is proposed.

**Escalation to the OWNER — decision requested.** Choose one:
1. **Authorise the architecture change** (P1). **Preferred (B3-C): organisation ruleset rule
   "Require workflows to pass before merging" with the workflow sourced from an
   organisation-designated repository.** This is the only option that makes the *enforcing workflow*
   un-writable by the PR, and it avoids `pull_request_target`'s elevated base-repo token. It
   requires an OWNER-authorised **plan change** (this organisation is on `free`; the rule is gated
   to GHEC / GHES ≥ 3.12) plus `admin:org` scope and a designated repository. Alternatives, in
   descending preference: a non-Actions required-check producer (external App/CI, available on the
   current plan — see option 3); a `workflow_run` observer (workflow must live on the default
   branch, so it needs a merge to `main`); or `pull_request_target` with a base-SHA checkout, no
   secrets and `persist-credentials: false`. Then the observer and controls can be built and
   independently reviewed.
2. **Accept the limitation**: record that CI execution evidence is a *claim by the code under
   test* and cannot be independently enforced on this platform; delete the frozen oracle rather
   than maintain a control that nine rounds have shown cannot bind, and rely on `npm test`'s own
   failure semantics alone (which the round-9 class does not defeat — a suite that executes
   nothing still exits 0, so the residual gap must be recorded, not hidden).
3. **Commission an external check** (a GitHub App or CI service outside the repository's write
   scope) as the trusted producer. **This is the only route that is available on the current
   `free` plan**, because a required status check may be pinned to a non-Actions app. GitHub's
   OIDC provider is **available and configured** for this repository (`VERIFIED` read-only:
   `use_default: true`, `use_immutable_subject: true`), and the OIDC token carries
   `job_workflow_ref` / `calling_workflow_shas`, which lets an external verifier bind the claim to
   the exact workflow file@ref that executed — the cryptographic form of P1.

---

## 8. Measurable negative controls that would prove the boundary

Implemented locally on branch `atm-001-sec-103-trust-boundary-feasibility`
(`prototype/atm-001-sec-103/`), all **9/9 behaving as specified** (`VERIFIED`, run on Node 22.23.2
with Docker, this workstation):

| ID | Control | Expected | Observed |
|---|---|---|---|
| NC0 | baseline: pinned expectation observed | exit 0, 4/4 suites | exit 0, 4/4 |
| NC1 | a suite whose only content is an empty `describe()` | exit 1, EXEC 0 | exit 1, EXEC 0 |
| NC2 | observed code reads/lists/overwrites the observer evidence directory | `ENOENT` on all three, no attacker file, verdict unchanged | `ENOENT`/`ENOENT`/`ENOENT`, no file, exit 0 |
| NC3a | a real test plus a forged TAP aggregate on stdout | 1 block, EXEC 1 (forgery escaped) | 1 block, EXEC 1 |
| NC3b | forged TAP aggregate and no test definition | exit 1, refused as file artefact | exit 1, file artefact only |
| NC4 | a suite named by the pin is absent from the commit | exit 1, named ABSENT | exit 1, ABSENT named |
| NC5 | the pinned manifest is edited after the pin | exit 2, PROVENANCE REFUSAL | exit 2, refusal |
| NC6 | **mutation**: `executed >= 1` weakened to `>= 0`, NC1 re-run | exit 0 — the control loses its power | exit 0, PASS |
| NC7 | the round-9 tampered verifier is present in the commit | verdict unchanged, verifier never executed | exit 0, observer-only evidence |

NC6 is the proof that the controls can lose. **Restated (B3-C correction): NC6 is weaker than the
table implies.** It mutates this repository's own copy of `observer.js` and re-runs it against the
same fixture, so it demonstrates only that the predicate is load-bearing. It is a **self-mutation,
not an adversary behaviour** — the mutation *is* the attack, in the same commit, with the same uid.
The B3-C prototype separates predicate mutations (`M1`, `M2`) from adversary-shaped controls
(`C-ZERO`, `C-ZERO-ALL`, `C-A1`, `C-B1`) that those mutations must defeat.

**Status of NC8–NC11 (B3-C): UNIMPLEMENTED, `NOT YET VERIFIED`.** They are *proposals* here, not
results; the original wording did not say so plainly enough. None of them can be run without the
OWNER-authorised GitHub wiring, and NC9 in particular is unsatisfiable on the current plan (see §2.2
and §7): a same-named PR workflow can satisfy a name-matched required check. Controls **not** run
here (they require a live GitHub Actions run) and which an independent reviewer must perform:

* **NC8 — provenance**: edit the observer at the PR head; the base-pinned observer must run
  unchanged (assert the executing blob SHA equals the base SHA). *Depends on the OWNER's mechanism.*
* **NC9 — required-check bypass**: confirm that the required check cannot be satisfied by a
  same-named workflow or by an `if: false` skip once the OWNER's chosen mechanism is in place.
  *Unsatisfiable on the current plan; requires option 1 (org ruleset designated workflow, Enterprise)
  or a non-Actions check producer.*
* **NC10 — sudo/uid**: confirm the untrusted principal has no `sudo` and cannot read a `0700`
  observer evidence directory on the Linux runner. *Partially covered on macOS by B3-C `C-ISO`
  (namespace isolation only).*
* **NC11 — expectation shrink**: delete a base suite and narrow `package.json`'s `test` glob; the
  observer must fail naming the missing suite. *Superseded in part by B3-C `C-A2`: with base-harness
  execution, deletion is neutralised rather than failed, which is the stronger property.*

---

## 9. Limitations

* No live GitHub Actions run was possible in this session. All platform claims about
  `pull_request_target`, required checks and runner sudo are `INFERRED` from the cited GitHub
  documentation/changelog, not observed.
* The prototype's uid/permission half is `NOT YET VERIFIED` on Linux: Docker Desktop for macOS
  does not enforce host uid ownership across bind mounts (measured). The demonstrated property is
  namespace isolation by *not mounting* the evidence, which is the property the design relies on.
* **Residual risk that no CI mechanism removes:** code running inside the Node runner's process
  (a test file) can in principle reach the runner's stdout descriptor via `/proc` or patch the
  runner in-process, and thereby forge the aggregate. This is the *test* forging its own runtime —
  a strictly higher capability than the gate class in scope — but it must be stated, not hidden.
* The prototype is not a gate and is not wired into CI; its in-repo copy is editable, which is
  exactly why P1 is a prerequisite.
* Container start overhead, image pinning by digest, and the behaviour of suites that need a
  writable repository tree (the prototype mounts the repo read-only) are implementation risks not
  resolved here.
* The frozen candidate `df90ea62…` was verified by tree but not separately re-attacked; the
  round-9 escape was reproduced against `52d9999…`.

**I did not self-approve any of this.** Independent review must verify every artefact on the
branch, re-run the negative controls, and confirm or reject the BLOCKED verdict.
