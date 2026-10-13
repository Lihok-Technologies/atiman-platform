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

* They match a check **by name** (and app). GitHub's own troubleshooting documentation describes,
  as a *fix*, adding a second workflow with the same name that always passes, and states that a
  job skipped by an `if:` conditional reports its status as **Success**. So a PR can satisfy — or
  turn green — a required job by editing the workflow it lives in.
  ([docs: troubleshooting required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/troubleshooting-required-status-checks))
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
  files are genuinely unreachable from job A. But the only bridge from A to B is the artefact, and
  A controls its bytes. Therefore **B cannot observe A's execution; it can only re-execute.**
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
  1. an external/reusable workflow pinned to a commit SHA (`uses: <owner>/<repo>/.github/workflows/observe.yml@<sha>`),
     called from a workflow the PR cannot rewrite;
  2. `pull_request_target` (workflow definition from the base branch) + a second checkout of the
     **base SHA** for the observer, with the PR head checked out only as data;
  3. a `workflow_run` observer triggered by the untrusted run (its workflow file comes from the
     default branch).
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
1. **Authorise the architecture change** (P1): name the provenance mechanism (reusable workflow
   pinned by SHA / `pull_request_target` with no secrets / `workflow_run` observer), then the
   observer and negative controls in §8 can be built and independently reviewed.
2. **Accept the limitation**: record that CI execution evidence is a *claim by the code under
   test* and cannot be independently enforced on this platform; delete the frozen oracle rather
   than maintain a control that nine rounds have shown cannot bind, and rely on `npm test`'s own
   failure semantics alone (which the round-9 class does not defeat — a suite that executes
   nothing still exits 0, so the residual gap must be recorded, not hidden).
3. **Commission an external check** (a GitHub App or CI service outside the repository's write
   scope) as the trusted producer.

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

NC6 is the proof that the controls can lose. Controls **not** run here (they require a live
GitHub Actions run) and which an independent reviewer must perform:

* **NC8 — provenance**: edit the observer at the PR head; the base-pinned observer must run
  unchanged (assert the executing blob SHA equals the base SHA).
* **NC9 — required-check bypass**: confirm that the required check cannot be satisfied by a
  same-named workflow or by an `if: false` skip once the OWNER's chosen mechanism is in place.
* **NC10 — sudo/uid**: confirm the untrusted principal has no `sudo` and cannot read a `0700`
  observer evidence directory on the Linux runner.
* **NC11 — expectation shrink**: delete a base suite and narrow `package.json`'s `test` glob; the
  observer must fail naming the missing suite.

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
