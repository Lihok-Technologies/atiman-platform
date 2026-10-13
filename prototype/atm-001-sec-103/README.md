# ATM-001-SEC-103 — trust-boundary feasibility probe (PROTOTYPE)

**Status: local feasibility probe. NOT a CI gate. NOT for merge. Not wired into any workflow.**

This directory exists to answer one question with a runnable mechanism rather than an
argument: *can an observer measure executed suite identities in a way the observed code
cannot read or alter?* It is deliberately **not** a tenth check on the existing design.

The full analysis, candidate-mechanism judgements and the verdict are in
[`docs/ATM-001-SEC-103-TRUST-BOUNDARY-FEASIBILITY.md`](../../docs/ATM-001-SEC-103-TRUST-BOUNDARY-FEASIBILITY.md).

## What it demonstrates (measured locally)

**Correction (B3-C defect fix).** An earlier revision of this file claimed four `evidence/`
artefacts were committed. Only one of them was: `reproduce-round9.sh`. The three `.log` files
were never committed, so the claim was false. **Root cause:** `.gitignore` line 17 is `*.log`, so
those files were silently excluded from `git add` — the claim described files git would never
track. That claim is **dropped**, and the one control log that could be reproduced has been
**filed** from a fresh run (with `git add -f`, a deliberate scoped exception; `.gitignore` was not
modified). The commit list below is what is actually on the branch:

* `evidence/negative-controls.log` — **committed, re-run 2026-10-14** on Node 22.23.2 /
  Docker 29.8.2: **9/9 controls behaved as specified** (exit 0). The file carries its own
  provenance header (command, Node and Docker versions, base commit).
* `evidence/reproduce-round9.sh` — **committed**, a runnable fixture that recreates the round-9
  escape against the frozen commit `52d9999…` in a throwaway worktree (nothing in the
  repository is modified).
* `oracle-round9-pass.log`, `oracle-honest-pass.log` — **NOT committed and NOT claimed.** The
  per-run figures quoted in the study (P2 duration 1.4 s dishonest vs 209.5 s honest) are
  *measurements reported in the study text*, not filed artefacts. Re-run
  `evidence/reproduce-round9.sh` to reproduce the escape and capture your own logs.

The round-9 escape itself is independently re-demonstrated, with filed logs, by the B3-C
prototype at [`../atm-001-sec-103-b3c/`](../atm-001-sec-103-b3c/) — see
`evidence/zero-execution-external-fail.log`.

`observer.js` runs each suite named by a **content-pinned manifest** inside a disposable
container:

* `--user 65534:65534` — the observed code is a different principal from the observer;
* repository mounted **read-only**, node_modules mounted read-only;
* **`--network none`**;
* the observer's evidence directory is mounted into **no** container, so it is not in the
  observed code's filesystem namespace at all (negative control NC2);
* no preload, no journal, no argv keying: the observer itself names `tests/<suite>` on the
  runner's command line and reads the Node runner's own TAP aggregate from the pipe it owns.

`negative-controls.js` is the evidence that the mechanism discriminates. It includes a
**mutation control (NC6)** that weakens the observer's single decision predicate and shows
the zero-execution control stops discriminating — a control that cannot lose is not evidence.

> **NC6 is weaker than it reads (B3-C correction).** NC6 mutates this repository's own copy of
> `observer.js` and re-runs it against the same fixture. That shows the predicate is
> load-bearing; it does **not** show an adversary behaviour, because the adversary is the
> mutation itself. It is a self-mutation, not an attack. The B3-C prototype separates the two:
> M1 and M2 are the predicate/configuration mutations, while C-ZERO, C-ZERO-ALL and C-A1 are
> adversary-shaped controls that the mutations are required to defeat.

## What it does NOT demonstrate — do not over-read this

1. **Code provenance is not solved here.** `observer.js` lives in the commit under test, so a
   pull request can edit it. The real design must invoke the observer from a ref the PR cannot
   write (`pull_request_target`, a `workflow_run` observer, a reusable workflow pinned to a
   commit SHA, **or an organisation ruleset workflow sourced from a repository the organisation
   designates**). That is a repository trust-posture change and is **not** implemented here.
2. **"A test body executed" is not unforgeable.** The Node runner escapes child stdout
   (verified: NC3a), but code running in the same container as the runner can in principle
   reach the runner's stdout descriptor through `/proc`. This residual is inherent to any
   mechanism that must produce evidence on the same machine that runs the code.
3. **The uid/permission half is unverified on this machine.** Docker Desktop for macOS does not
   enforce host uid ownership across bind mounts (measured: a host `0700` directory mounted
   into a container is readable and writable by uid 65534). The design therefore relies on
   *not mounting* the evidence — a namespace property — rather than on permission bits. Linux
   uid semantics (GitHub-hosted runners) are **INFERRED, not verified here**.
4. **The image is not pinned by digest** in the prototype (`node:22`).
5. **Two holes this prototype does not close (B3-C).** It pins suite *identities*, not content
   (a base-named suite could be gutted at head and keep its name), and it runs `npm ci` with the
   caller's lockfile, so a PR `postinstall` would execute in the trusted job. Both are closed in
   the B3-C prototype (`C-A1` + `M1` for the content hole, `C-B1` + `M2` for the dependency
   hole); see [`../../docs/ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md`](../../docs/ATM-001-SEC-103-B3C-OUT-OF-BAND-ASSURANCE.md).

## Running it

```bash
# 1. baseline: every pinned suite observed
PIN=$(shasum -a 256 prototype/atm-001-sec-103/manifest.txt | awk '{print $1}')
node prototype/atm-001-sec-103/observer.js \
  --repo . --manifest prototype/atm-001-sec-103/manifest.txt --pin "$PIN" \
  --evidence /tmp/atm103-ev --scratch /tmp/atm103-scratch \
  --node-modules ./node_modules

# 2. negative controls
node prototype/atm-001-sec-103/negative-controls.js \
  --repo . --node-modules ./node_modules
```

Requires Docker. Failed controls exit non-zero.
