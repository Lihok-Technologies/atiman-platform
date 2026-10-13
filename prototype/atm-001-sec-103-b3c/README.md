# ATM-001-SEC-103-B3-C — out-of-band execution observer (LOCAL PROTOTYPE)

**Status: local feasibility prototype. NOT a CI gate. NOT for merge. NOT wired into any workflow.**

It answers one question with a runnable mechanism rather than an argument: *can an observer measure
which suites executed, from harness content the party under test cannot substitute, while the
observed code cannot reach the evidence?* The architecture assessment, the candidate-mechanism
judgements and the verdict are in
[`docs/ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md`](../../docs/ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md).

## What it adds over `prototype/atm-001-sec-103/`

* **HOLE A closed — base harness, head subject.** For every expected suite path that exists at
  `base/`, the bytes executed are the **base** bytes (recorded by content hash); the head copy of
  that path is ignored. The only head-sourced execution surface is a genuinely head-added suite.
  A gutted or deleted base suite cannot shrink the observed execution.
* **HOLE B closed — no untrusted install in the trusted job.** The observer installs nothing and
  mounts a base-pinned `node_modules` read-only. `--deps-mode head-install-trusted` exists **only**
  so the control can be shown to lose; it is never the default.
* **Zero-execution external FAIL.** The PR-authored gate prints a green PASS while executing zero
  suites; the observer's independently measured verdict is FAIL.

## Layout

```
base/           pinned base ref: honest harness suites + benign package.json/lock
head/           PR head as DATA: gutted base-named suite, head-added no-op, marker postinstall,
                and a round-9-shape gate that prints green PASS while executing zero suites
head-clean/     head without the deliberate no-op (control C0 baseline)
head-del/       head with a base-named suite deleted (control C-A2)
head-allzero/   only head-added no-op suites; a green gate (control C-ZERO-ALL)
manifest.txt    pinned expectation (base-derived), bound by sha256 supplied out of band
manifest-zero.txt  expectation for the literal zero-execution case
observer.js     the observer
controls.js     the controls, including the two mutations
evidence/       filed logs (see below)
```

## Running it

Requires Docker and Node 22 (to match CI):

```bash
/opt/homebrew/opt/node@22/bin/node controls.js --work /tmp/b3c-ctl
```

A single observation:

```bash
PIN=$(shasum -a 256 manifest.txt | awk '{print $1}')
/opt/homebrew/opt/node@22/bin/node observer.js \
  --base ./base --head ./head --manifest ./manifest.txt --pin "$PIN" \
  --evidence /tmp/b3c-ev --scratch /tmp/b3c-scratch
```

Exit: `0` every expected suite observed to execute ≥ 1 test case and fail none; `1` an observed
violation; `2` usage, provenance or setup error.

## Controls (11/11 `VERIFIED`, Node 22.23.2, Docker 29.8.2)

| ID | Control | Expected |
|---|---|---|
| C0 | baseline, base harness vs head subject | exit 0, `environment.test.js` `harnessFrom=base`, `EXEC 3` |
| C-ZERO | subject prints green PASS while zero suites executed; observer re-executes | gate exit 0 + PASS; observer exit 1, `NOT OBSERVED` |
| C-ZERO-ALL | every expected suite is a no-op | exit 1, observed 0 of 3, violations 3 |
| **C-A1** | **HOLE A:** base-named suite gutted at head | `harnessFrom=base`, executed bytes == base blob, `EXEC 3` |
| M1 | mutation: exec tree overlays head tests | executed bytes == head blob, `EXEC 0`, exit 1 |
| C-A2 | base-named suite deleted at head | deletion neutralised, `EXEC 3` from base bytes |
| **C-B1** | **HOLE B:** head `postinstall` marker, safe mode | `installRanInTrustedJob=false`, marker absent |
| M2 | mutation: head lockfile installed in the trusted job | `installRanInTrustedJob=true`, marker **present** |
| C-NOGATE | observer never executes the repository verifier | no probe marker; journal = observer runs only |
| C-ISO | P3: observed code attacks the evidence directory | `ENOENT` on read/write/list; no attacker file |
| C-PROV | manifest edited after the out-of-band pin | exit 2, `PROVENANCE REFUSAL` |

`M1` and `M2` are the discriminators: they show `C-A1` and `C-B1` can lose, so those controls are
evidence rather than decoration.

## Filed evidence

* `evidence/negative-controls.log` — the full 11/11 control run.
* `evidence/zero-execution-external-fail.log` — the subject's green PASS and the observer's
  external FAIL, side by side.

**Filing note (root cause of the study's defect #1).** `.gitignore` line 17 is `*.log`, so evidence
logs are **silently excluded** from `git add` — this is why the study's README claimed `.log` files
that were never committed, and it would have silently dropped these too. These two files are filed
as a **deliberate, scoped exception** (`git add -f`). `.gitignore` was **not** modified, so no
repo-wide behaviour changed; and because a tracked path is no longer subject to `.gitignore`, future
updates to these exact paths are tracked normally. If the project prefers a general fix, the correct
change is a scoped negation such as `!prototype/**/evidence/*.log` — an OWNER/repo-config decision,
not taken here.

## What it does NOT demonstrate — do not over-read this

1. **Provenance of the observer file itself is not solved here.** `observer.js` lives in the commit
   under test. Only the GitHub wiring (`pull_request_target`, `workflow_run`, or an organisation
   ruleset workflow sourced from a designated repository) can base-source it. The local prototype
   proves the execution, content, expectation and isolation properties — not P1.
2. **"A test body executed" is not unforgeable.** Code in the same container as the runner can in
   principle reach the runner's stdout descriptor via `/proc`. Inherent residual.
3. **The uid half is unverified on Linux.** Docker Desktop for macOS does not enforce host uid
   ownership across bind mounts. The property relied on is *not mounting* the evidence — a namespace
   property, demonstrated by `C-ISO`.
4. **The image is not pinned by digest** (`node:22`).
5. **No enforcement attachment.** On this organisation's `free` plan, none of this can be made a
   merge gate: a required status check is name-matched and the GitHub Actions app is shared. See
   §2.3 of the design document.
