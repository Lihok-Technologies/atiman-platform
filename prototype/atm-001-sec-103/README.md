# ATM-001-SEC-103 — trust-boundary feasibility probe (PROTOTYPE)

**Status: local feasibility probe. NOT a CI gate. NOT for merge. Not wired into any workflow.**

This directory exists to answer one question with a runnable mechanism rather than an
argument: *can an observer measure executed suite identities in a way the observed code
cannot read or alter?* It is deliberately **not** a tenth check on the existing design.

The full analysis, candidate-mechanism judgements and the verdict are in
[`docs/ATM-001-SEC-103-TRUST-BOUNDARY-FEASIBILITY.md`](../../docs/ATM-001-SEC-103-TRUST-BOUNDARY-FEASIBILITY.md).

## What it demonstrates (measured locally)

Measured outputs are kept verbatim under [`evidence/`](evidence/):

* `negative-controls.log` — 9/9 controls behaving as specified;
* `oracle-round9-pass.log` — the frozen oracle returning **PASS** for a gate that executed
  zero suites (P2 duration 1.4 s);
* `oracle-honest-pass.log` — the honest baseline for the same phases (P2 duration 209.5 s);
* `reproduce-round9.sh` — a runnable fixture that recreates the round-9 escape against the
  frozen commit `52d9999…` in a throwaway worktree (nothing in the repository is modified).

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

## What it does NOT demonstrate — do not over-read this

1. **Code provenance is not solved here.** `observer.js` lives in the commit under test, so a
   pull request can edit it. The real design must invoke the observer from a ref the PR cannot
   write (`pull_request_target`, a `workflow_run` observer, or a reusable workflow pinned to a
   commit SHA). That is a repository trust-posture change and is **not** implemented here.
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
