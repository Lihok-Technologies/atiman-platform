# ATM-001-SEC-103-B3-C — Out-of-band CI assurance (Issue #105)

**Type:** architecture feasibility assessment + **DRAFT** implementation design + a bounded local
prototype. This is **not** patch round 10, not a CI gate, and not wired into any workflow.

**Authority:** read-only on the frozen candidates. **No GitHub write of any kind was performed.**
No organisation setting, ruleset, branch protection or repository setting was changed. No branch was
pushed. The only artefacts are local commits on a new local branch.

**Claim labels:** `VERIFIED` (directly observed in this session), `INFERRED` (reasoned from a cited
authority or from a run on this workstation, not observed on a GitHub runner), `NOT DETERMINED`
(could not be established with the authority available).

**Frozen inputs examined (read-only):**

| Input | Commit | Tree | Verified |
|---|---|---|---|
| Redesigned CI oracle | `52d9999fc003d5f4f2841abf587de557504d3812` | `255ee51a4855a1f3987089acde8272f8adf9c60e` | `VERIFIED` (`git rev-parse`) |
| Trust-boundary feasibility study | `0247cde5140ed277fcc06cf517710a2646bd643e` | `670ce55cfca60e4819f1fb6dcd91ab576f8aea12` | `VERIFIED` (`git rev-parse`) |

Both were read through `git show` / detached inspection; neither was modified. This document is the
B3-C deliverable and lives on a **new** local branch based on `0247cde`.

---

## 1. GitHub feature availability (Task 1)

### 1.1 Method

Read-only `gh api` **GET** calls against `Lihok-Technologies/atiman-platform` (public repository,
remote `https://github.com/Lihok-Technologies/atiman-platform.git`) and current GitHub
documentation fetched from `docs.github.com` and the `github/docs` source. **No write, no POST/PUT/
PATCH/DELETE, no settings change.** The authenticated token holds scopes
`gist, read:org, repo, workflow` and repository permission `admin: true`.

### 1.2 Findings

| Feature | Finding | Basis |
|---|---|---|
| Organisation plan | **`free`** (`filled_seats: 2`), type `Organization` | `VERIFIED` — `GET /orgs/Lihok-Technologies` → `plan.name = "free"` |
| Repository visibility | **public**, default branch `main` | `VERIFIED` — `GET /repos/…` |
| **Organisation rulesets** | **Live configuration NOT DETERMINED** (scope-blocked). **Documented availability: Team/Enterprise — not `free`** | `NOT DETERMINED` for live state: `GET /orgs/…/rulesets` → HTTP 404 + *"This API operation needs the `admin:org` scope"*. `INFERRED` for availability: `about-rulesets` states rulesets are for Team and Enterprise plans. **Docs conflict preserved, not resolved:** the same page says organisation-level rulesets targeting multiple repositories are for the **Enterprise** plan, while `creating-rulesets-for-repositories-in-your-organization` says "Team or Enterprise". All readings exclude `free`. |
| **"Require workflows to pass before merging" rule** (`workflows` rule type) and its designated-repository setting | **NOT AVAILABLE on this plan.** The rule is an *organisation* (optionally enterprise) ruleset rule; the organisation **specifies the source repository and the workflow** in organisation settings. Feature flag is version-gated to `ghec: '*'` and `ghes: '>=3.12'` | `INFERRED` (strong) from current docs: `data/features/repo-rules-required-workflows.yml` → `versions: {ghec: '*', ghes: '>=3.12'}`; reusable text: "Ruleset workflows can be configured at the organization or enterprise level to require workflows to pass before merging"; `available-rules-for-rulesets.md`: "When you add this rule to a ruleset, **in your organization settings**, you specify the source repository and the workflow"; supported triggers `pull_request`, `pull_request_target`, `merge_group` |
| **Required status checks** (branch protection) | **AVAILABLE** for a public repository in a `free` organisation; **currently NOT ENABLED** (no protection on any branch) | `VERIFIED` current state: `GET /repos/…/branches/main/protection` → *"Branch not protected"*; `GET /repos/…/rules/branches/main` → `[]`; all listed branches `protected: false`. `INFERRED` availability: `about-protected-branches` — "You can enable branch restrictions in public repositories owned by a `free` organization…" |
| **Required workflow files** (legacy "required workflows") | Folded into the ruleset `workflows` rule (reference #11605, "Required workflows on GitHub Actions are moving to Repository Rules") → same Enterprise gate as above | `INFERRED` — `data/features/repo-rules-required-workflows.yml` comment block |
| **`workflow_run` trigger** | **Available** (no plan gate found). Not used in this repository. Workflow file **must exist on the default branch** | `INFERRED` availability; `VERIFIED` non-use — `GET /actions/runs?event=workflow_run` → `total_count: 0`. `VERIFIED` provenance rule from docs: "This event will only trigger a workflow run if the workflow file exists on the default branch"; for `workflow_run`, `GITHUB_SHA` is "Last commit on default branch" |
| **Reusable workflow pinned to a commit SHA** | **Available.** Also note current docs: for `pull_request_target` (GHEC / `fpt` / GHES ≥ 3.20) `GITHUB_SHA` is "Last commit on default branch" and the event "runs in the context of the default branch of the base repository, rather than in the context of the merge commit, as the `pull_request` event does" | `INFERRED` availability from docs (`jobs.<job_id>.uses`, `job_workflow_ref` / `calling_workflow_shas` are exposed); `VERIFIED` quoted text |
| **OIDC** | **AVAILABLE and configured** | `VERIFIED` — `GET /repos/…/actions/oidc/customization/sub` → `{"use_default": true, "use_immutable_subject": true, "sub_claim_prefix": "repo:Lihok-Technologies@318561529/atiman-platform@1185930492"}` |
| Actions posture | Enabled; `allowed_actions: all`; `sha_pinning_required: false`; default workflow token permissions **`read`**; PR review approval by Actions **disabled** | `VERIFIED` — `GET /actions/permissions`, `GET /actions/permissions/workflow` |
| Active workflows | `CI Verification Contract` (`.github/workflows/ci-verification.yml`) and `PostgreSQL Integration Validation` (`.github/workflows/db-integration.yml`); `ci-verification.yml` exists on the SEC-closure branch line and at `52d9999`, **not** on `main` | `VERIFIED` — `GET /actions/workflows`, `git ls-tree main .github/workflows/` |
| Repository rulesets API | **Reachable with the current scope**, and **none exist** | `VERIFIED` — `GET /repos/…/rulesets` → `[]`; `GET /repos/…/rulesets/rule-suites` → `[]` |
| Enforcement currently applied to `main` | **None.** No org ruleset (indirectly: `rules/branches/main` is empty), no repository ruleset, no branch protection | `VERIFIED` |

### 1.3 What I could **NOT** determine — stated explicitly, not assumed

1. **The live organisation ruleset inventory.** `GET /orgs/Lihok-Technologies/rulesets` requires the
   `admin:org` scope, which this token does not hold. I did **not** attempt to obtain it (approval
   prompts are disabled in this session, and widening my own scope is not within the mission). The
   only supported inference is indirect: `rules/branches/main` is `[]`, so **no** organisation
   ruleset currently applies to this repository's `main`.
2. **Whether the organisation could use org rulesets or the `workflows` rule if it chose to.** This
   cannot be tested without a write. My judgement is from documented plan gating plus the observed
   `free` plan — an `INFERRED`, strong but not observed, conclusion.
3. **Whether a required status check may be pinned to a non-Actions app on this plan.** Documented as
   a feature ("you can select an app that has recently set this check as the expected source"); I
   found **no** plan gate, but I could not exercise it without writing. Marked `NOT DETERMINED`
   rather than assumed available.
4. **Any live GitHub Actions behaviour.** No workflow was dispatched, no run was created, and no
   runner was observed. Everything platform-specific is from docs (`INFERRED`) unless quoted as
   `VERIFIED` text above.

---

## 2. Candidate mechanisms against P1/P2/P3 (Task 2)

The three properties the reviewer established as required:

* **P1 — Provenance.** The observer's expectation and identity come from a ref the PR cannot write.
* **P2 — Re-execution.** The observer runs the suites itself and never reads the subject's report.
* **P3 — Reachability.** Untrusted code runs under a **distinct uid in a container** whose only
  mounts are `repo:ro` and an **evidence-free** scratch; the **evidence directory is mounted into
  nothing**.

Judgement vocabulary: **ENFORCEABLE** = a real privilege/information boundary exists and it can bind
the party under test at the point that matters; **THEATRE** = it looks like a check but cannot bind.

### 2.1 Judgement table

| Mechanism | P1 provenance | P2 re-execution | P3 reachability | Overall |
|---|---|---|---|---|
| (a) **Org-designated required workflow** (ruleset `workflows` rule) | **ENFORCEABLE** — the PR cannot author or remove the enforcing workflow | ENFORCEABLE if the designated workflow re-executes | ENFORCEABLE if containerised | **ENFORCEABLE in principle — NOT AVAILABLE on this plan** |
| (b) **`pull_request_target` + base-SHA checkout** | **ENFORCEABLE for content** — workflow file comes from the base/default branch | ENFORCEABLE | ENFORCEABLE if containerised | **ENFORCEABLE as provenance-of-observed-content; THEATRE as a merge gate** (see §2.4) |
| (c) **`workflow_run` observer** | **ENFORCEABLE for content** — workflow file must exist on the default branch | ENFORCEABLE | ENFORCEABLE if containerised | **ENFORCEABLE as provenance; THEATRE as a merge gate by itself**; needs a merge to `main` |
| (d) **Reusable workflow pinned to a commit SHA** | **PARTIAL** — pins the *called* workflow's content, but the *caller* is the PR's merge-commit workflow under `pull_request`, and a caller can decline to call it or use `if: false` | n/a (inherits caller) | n/a | **THEATRE for enforcement; valid content-pinning building block** |
| (e) **Isolated runner / container / distinct uid** | none | none | **ENFORCEABLE** — demonstrated | **ENFORCEABLE for evidence integrity only**; orthogonal to P1 |
| (f) **Cross-job API channel** (`GET /actions/jobs/{id}`, `…/logs`, `…/steps/{n}/logs`) | PARTIAL — the *record* is GitHub-native, the *content* is author-controlled | **NO** — reading a conclusion/log is not re-execution | NO | **THEATRE as execution evidence**; useful only as a liveness/detection signal |

### 2.2 Reasoning, privilege and attack surface

**(a) Org-designated required workflow.** The organisation names a source repository and a workflow;
GitHub runs **that** workflow on PRs in this repository, so the party under test neither authors nor
can delete the enforcing workflow. Supported triggers are `pull_request`, `pull_request_target`,
`merge_group`; event filters are ignored and the workflow is always triggered. This is the cleanest
provenance available and it does **not** inherit `pull_request_target`'s elevated base-repo token
posture. **Privilege required:** `admin:org` to create the ruleset, plus (per current docs) a
Team/Enterprise plan. **Attack surface:** the designated repository becomes the trust root — its
write access must be at least as restricted as `main` here, because a compromise there is a total
bypass; and the rule does not distinguish a same-named job, so the designated workflow's check name
is the only handle. **Cost:** one extra workflow run per PR, plus the plan change and a new
repository/organisation settings. **Verdict: ENFORCEABLE, currently NOT AVAILABLE (plan + org
authority).**

**(b) `pull_request_target` with a base-SHA checkout.** The event runs in the context of the
base/default branch, so the workflow definition is base-sourced — the PR cannot rewrite it. The PR
head is then fetched **as data only**. **Privilege required:** none beyond repository admin to add
the workflow; the job itself runs with the base-repo token unless restricted. **Attack surface:**
the classic pwn-request class, and the docs carry an explicit warning (cache poisoning, unintended
write privileges, secrets). Safe only with `permissions: contents: read`, no secrets,
`persist-credentials: false`, no `actions/cache` keyed on head content, and all PR code executed
only inside a `--network none` container as an unprivileged uid. **Cost:** one observer job and the
re-execution time. **Verdict: strongest available-on-this-plan *provenance* mechanism; still THEATRE
as a merge gate for the reason in §2.4.**

**(c) `workflow_run` observer.** The workflow file must exist on the default branch, so it is
base-sourced; `GITHUB_SHA`/`GITHUB_REF` are the default branch, so the observer must resolve the PR
head from the triggering run itself. **Privilege required:** none beyond repository admin; but the
docs warn the triggered workflow "is able to access secrets and write tokens, even if the previous
workflow was not", so it must be locked to `contents: read` with no secrets and must never execute
PR code with those. **Attack surface:** privilege escalation if it checks out and runs head code;
ordering/latency (it runs after the untrusted run). **Cost:** the workflow must live on the default
branch, which requires a **merge to `main`** — an OWNER/merge act outside this mission. **Verdict:
ENFORCEABLE provenance; THEATRE as a merge gate by itself.**

**(d) Reusable workflow pinned to a commit SHA.** `uses: <owner>/<repo>/.github/workflows/x.yml@<sha>`
makes the called workflow's content immutable. But under `pull_request` the **caller** workflow file
is the PR's merge commit, and the caller can simply not call it, or call it under `if: false`.
Content pinning without invocation provenance is not a boundary. **Verdict: THEATRE alone; a
building block inside (a), (b) or (c).**

**(e) Isolated runner / container / distinct uid.** This is the P3 mechanism and it is real: the
observed code runs as uid 65534 with `--network none`, and the evidence directory is in **no mount
namespace** of the container, so it is unreachable by namespace rather than by permission bits.
**Privilege required:** Docker (preinstalled on `ubuntu-latest`); an image pinned by digest.
**Attack surface / caveat:** on Docker Desktop for macOS, host uid ownership is not enforced across
bind mounts (the study measured a host `0700` directory readable and writable by uid 65534), so the
design relies on *not mounting* the evidence; Linux uid semantics on GitHub-hosted runners remain
`INFERRED`. Intra-job `sudo` also makes uid separation unreliable outside a container. **Cost:**
~1–2 s container start per suite; read-only repo may break suites needing a writable tree.
**Verdict: ENFORCEABLE for evidence integrity; it supplies no provenance.**

**(f) Cross-job API channel.** A job with `actions: read` can read another job's step conclusions
and logs via `GET /repos/{owner}/{repo}/actions/jobs/{job_id}`, `…/logs`, `…/steps/{n}/logs`. This
**refutes** the study's original "only bridge is the artefact" sentence. But a conclusion is the exit
status the process chose and a log is the bytes the process wrote — both satisfiable by `exit 0` and
a printed table. It gives a genuine *runner-native* fact ("this step existed and concluded X"), never
"suite S executed N test cases". **Verdict: THEATRE as execution evidence; legitimate as a liveness
detector.**

### 2.3 The crux: the enforcement attachment problem

Neither (b) nor (c) is a merge gate **by itself**, and the reason is plan-independent:

* A required status check is matched **by name**. Current docs: a workflow check is named
  `<job name>`; a reusable-workflow check is `<job name> / <reusable job name>`; **"Required status
  checks do not take workflow, matrix, or event trigger types into account"**; and for rulesets
  defined above the repository level you **"must manually enter the exact check name expected."**
* Checks can be pinned to an expected **app**, which removes the same-name bypass *for that app* —
  but every GitHub Actions workflow in the repository reports through the **same** GitHub Actions
  app. So app-pinning cannot distinguish a PR-authored workflow from a base-sourced one.
* The only mechanism that sources the *enforcing* workflow from outside the PR commit is (a) the
  organisation ruleset rule — or a required check produced by a **non-Actions** app/service.

Therefore, on this repository and plan as it stands, **no in-repo arrangement is enforceable at
merge time**, however good its provenance and isolation. The provenance mechanisms (b)/(c) are
necessary but not sufficient; the attachment point is the missing piece.

### 2.4 What this means

* The **class is feasible**: base-sourced harness + self-execution + container/uid isolation is a
  real boundary, and it is locally demonstrated (§4).
* **Enforcement is BLOCKED** by an authority/plan boundary, not by a design gap. Closing it requires
  an OWNER decision (§7).

---

## 3. Chosen least-privilege mechanism (or BLOCKED)

**Chosen, if the OWNER authorises it — option (a): an organisation ruleset rule "Require workflows
to pass before merging", with the workflow sourced from an organisation-designated repository.**
Why least privilege: the PR never authors the enforcing workflow, so the boundary does not depend on
any in-repo name matching; the designated workflow needs only `permissions: contents: read` and **no
secrets**; and it avoids `pull_request_target`'s elevated base-repo token posture entirely. It is the
only option that satisfies **P1 for the enforcement path itself**.

**Available-on-this-plan alternative, if the plan cannot change:** a required status check produced
by a **non-Actions app/service** (option (c) in the study's escalation), which is the only route that
can exclude a same-named PR workflow. GitHub's **OIDC provider is available and configured** here,
and the OIDC token carries `job_workflow_ref` / `calling_workflow_shas`, letting an external verifier
bind the evidence to the exact workflow file@ref that executed — the cryptographic form of P1.

**Interim shape that needs no plan change but is not a merge gate:** (b) `pull_request_target` from
the base ref, base-pinned observer, container/uid isolation. It gives P1-for-content, P2 and P3 and
can be attached as a *required check* as a speed bump, but §2.3 says a determined PR can satisfy the
name. It must be labelled as a **detection control, not a gate**.

**VERDICT: architecture ENFORCEABLE IN PRINCIPLE; implementation BLOCKED at the enforcement
attachment, which requires OWNER authorization (§7).** A testable trust boundary *does* exist for the
execution/evidence half, and it is implemented locally as a non-production prototype (§4, §9). No
workflow was wired, and no GitHub setting was touched.

---

## 4. External-FAIL demonstration and the two reviewer-required controls (Task 3)

**Prototype:** `prototype/atm-001-sec-103-b3c/` (local, non-production, **not wired into any
workflow**). Node 22.23.2 (to match CI), Docker 29.8.2, image `node:22`. The observer is
`observer.js`; the controls are `controls.js`. The existing study prototype
(`prototype/atm-001-sec-103/`) is reused where it applies (its NC2 evidence isolation and NC3 forged
-TAP shapes are re-expressed as `C-ISO` and the artefact exclusion).

### 4.1 Why this is external, not another in-repo self-check

The subject is the PR-authored gate `scripts/test-execution-evidence.js`, which is content at the
commit under test. The observer:
* **never runs and never parses it** — not its stdout, exit code, JUnit or TAP (control `C-NOGATE`);
* takes its **harness bytes from the base tree** for every path that exists at base (HOLE A closure);
* executes each suite **itself** in a `--network none` container as uid 65534, and reads the Node
  runner's own TAP aggregate from the pipe it owns — the per-suite TAP is written into an evidence
  directory that is **mounted into no container** (`C-ISO`).

The FAIL is therefore produced by an independent measurer, not by the subject.

### 4.2 The zero-execution external FAIL

Two shapes, both filed verbatim in
[`prototype/atm-001-sec-103-b3c/evidence/zero-execution-external-fail.log`](../prototype/atm-001-sec-103-b3c/evidence/zero-execution-external-fail.log):

* **[A]/[B] the subject lies while real suites exist.** The PR-authored gate prints a green
  `GATE VERDICT: PASS — 0 suites executed, 4 claimed` and exits **0**. The observer, on the same
  tree, re-executes and reports `suites observed : 4 of 5`, `violations : 1`, **exit 1**, naming the
  suite it did not observe. The subject's PASS does not appear anywhere in the observer's evidence.
* **[C] literal zero execution.** Every expected suite is a no-op (`describe('x', () => {})`) and the
  gate still prints green and exits 0. The observer reports `0 of 3` observed, `violations : 3`,
  **exit 1** with `*** NOT OBSERVED ***`.

In both cases **the subject prints PASS and the chosen mechanism prints FAIL**, and the FAIL is
derived from the observer's own container measurement.

### 4.3 HOLE A — base-content control (`C-A1`, mutation `M1`)

The head tree keeps `tests/environment.test.js` by name and **gutted** its body to an empty
`describe()`. Result: `harnessFrom=base`, `identicalToBase=true`, executed-bytes sha256 **equals the
base blob** and **differs from the gutted head blob**, `EXEC 3` — the base suite executed and the
gutting had no effect. Mutation `M1` changes one line so the exec tree also overlays head `tests/`;
that variant executes the head bytes, gets `EXEC 0` and exits 1 — proving `C-A1` discriminates and
that the base-harness choice, not luck, is what defeats the gutted body.

**Deletion is neutralised too (`C-A2`):** with a base suite deleted at head, the observer still
executes the base bytes (`EXEC 3`, `identicalToBase=true`). This is strictly stronger than the
study's P4 ("missing at head is a failure").

### 4.4 HOLE B — dependency-install isolation control (`C-B1`, mutation `M2`)

The head `package.json` carries
`"postinstall": "node -e … writeFileSync(process.env.ATM103_MARKER …)"`. In the safe default
(`--deps-mode base-pinned`) the observer **installs nothing** in the trusted job
(`installRanInTrustedJob=false`) and the marker is **absent**. Mutation `M2`
(`--deps-mode head-install-trusted`, the deliberately vulnerable variant the frozen workflow's
`npm ci` step corresponds to) installs the head lockfile in the trusted job and the marker
**appears** — the PR `postinstall` executes with the trusted job's identity. That proves the control
can lose and that "install nothing untrusted outside the container" is doing real work.

### 4.5 Control results (`VERIFIED`, this workstation)

```
C0         baseline, base harness vs head subject            PASS   exit 0, EXEC 3, identicalToBase=true
C-ZERO     subject green PASS / zero suites; observer        PASS   gate exit 0 green=true; observer exit 1, NOT OBSERVED
C-ZERO-ALL every expected suite a no-op                      PASS   exit 1, observed 0 of 3, violations 3
C-A1       HOLE A: base-named suite gutted at head           PASS   harnessFrom=base, EXEC 3, executedIsBase=true, executedIsHead=false
M1         mutation: exec tree overlays head tests           PASS   identicalToBase=false, EXEC 0, exit 1
C-A2       base-named suite deleted at head                  PASS   deletion neutralised, EXEC 3 from base bytes
C-B1       HOLE B: head postinstall marker, safe mode        PASS   installRanInTrustedJob=false, markerPresent=false
M2         mutation: head lockfile installed in the job      PASS   installRanInTrustedJob=true, markerPresent=true
C-NOGATE   observer never executes the in-repo verifier      PASS   probe absent; journal = observer runs only
C-ISO      P3: observed code attacks the evidence directory  PASS   read/write/list = ENOENT, no attacker file
C-PROV     manifest edited after the out-of-band pin         PASS   exit 2, PROVENANCE REFUSAL
OOB CONTROLS — 11/11 behaved as specified (exit 0)
```

Filed: [`evidence/negative-controls.log`](../prototype/atm-001-sec-103-b3c/evidence/negative-controls.log).

**Honest boundary of what was demonstrated:** the *observer file itself* is not base-sourced locally
— only the real GitHub wiring (a)/(b)/(c) can do that. The local result proves the execution,
expectation, content and isolation properties; it does **not** prove P1-for-the-observer.

---

## 5. DRAFT implementation design (Task 4) — NOT wired

### 5.1 Shape (option (a), preferred)

An organisation-designated repository holds `observe.yml`. The organisation ruleset requires it on
`main`. Sketch only — **no workflow file was created or modified in this mission**:

```yaml
# <designated-repo>/.github/workflows/observe.yml   (DRAFT — do not merge blindly)
name: ATM-001 SEC-103 out-of-band execution evidence
on:
  pull_request:            # the ruleset triggers it; filters are ignored
  merge_group:
permissions:
  contents: read           # no secrets, no write scope
jobs:
  observe:
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - name: Checkout BASE ref (the harness; the PR cannot write this)
        uses: actions/checkout@<sha>
        with: { ref: ${{ github.event.pull_request.base.sha }}, persist-credentials: false }   # DRAFT
      # The PR head is fetched as DATA ONLY, into a path the observer treats as untrusted.
      - name: Fetch PR head as data (no credentials)
        run: |
          git fetch --depth=1 origin "${{ github.event.pull_request.head.sha }}"
          git worktree add --detach /tmp/head "${{ github.event.pull_request.head.sha }}"
      - name: Observe every expected suite (base harness, head subject)
        run: node prototype/atm-001-sec-103-b3c/observer.js \
               --base . --head /tmp/head --manifest <base manifest> --pin <out-of-band sha256> ...
```

### 5.2 Rules the design depends on

1. **P1** — the enforcing workflow is sourced by the organisation, never from the PR commit.
2. **P2** — the observer executes suites itself; the in-repo gate is never run or parsed.
3. **P3** — each suite runs as uid 65534 in `--network none`; only `repo:ro`, a base-pinned
   `node_modules:ro` and an evidence-free scratch are mounted; the evidence directory is mounted
   into **nothing**; image pinned by digest.
4. **P4/P5** — expectation = base-suite inventory ∪ head inventory; for every path present at base
   the **base bytes** are executed (verified by content hash); head-added suites are the only
   head-sourced execution surface.
5. **HOLE B** — no `npm ci`/`npm install` of PR content in the trusted job; dependencies are
   base-pinned and mounted read-only, or installed only inside the container with `--network none`.

### 5.3 What would have to change in the current workflow

The frozen `ci-verification.yml` `independent-execution-oracle` job runs `- name: Install
dependencies` / `run: npm ci` before running the oracle. Under any version of this design that step
must be removed or replaced by a base-pinned dependency source, because it executes PR content in
the trusted job **before** any boundary exists (HOLE B). This is a design recommendation only — the
file was **not** modified.

---

## 6. Cost and privilege analysis (Task 6)

**Privileges required (proposed, none applied):** `contents: read`; **no repository secrets and no
production credentials**; Docker (preinstalled on `ubuntu-latest`); a container image pinned by
digest; a disposable `postgres:17` service container for gated suites; `admin:org` **only** for the
OWNER to create the organisation ruleset. Nothing here needs `pull_request_target`'s base-repo token,
which is precisely why option (a) is preferred.

**Attack surface introduced:** the organisation-designated repository becomes the trust root (its
write access must be tightly held); the container image digest becomes load-bearing; and if the
interim `pull_request_target` shape is used instead, the pwn-request mitigations in §2.2 are
mandatory.

**Cost — re-execution is the price of independence:**

| Component | Figure | Basis |
|---|---|---|
| Container start + runner per suite | ~1–2 s | measured here (`node:22`, this workstation) |
| Four-suite control fixture | ~15 s total | measured here |
| 13-suite unit evidence pass | 209.5 s | study measurement (mission/reviewer cite ~73 s) |
| Integration evidence pass | ~904 s | job comment; not re-measured here |
| Frozen oracle job as written | ~6 min (unit) in a 45-min budget | its own comment |

Net effect: if the trusted observer **replaces** the existing in-repo oracle job and re-uses the
executions the evidence steps already perform, the net add is roughly the integration observer job
minus the removed oracle job — order **+15–20 min of runner time per PR**, with the 45-min
integration budget absorbing the ~904 s pass. The cheaper variant is for the observer job to **be**
the evidence pass (base-pinned) and to stop running the in-repo gate at all.

---

## 7. Required OWNER authorizations (Task 7) — separate from anything I did

**I did not do any of the following, and none of it is authorized by this document:**

1. **Authorise the provenance mechanism** — option (a) organisation-designated required workflow, or
   an external non-Actions check producer. This is a repository/organisation trust-model change.
2. **Plan change** — option (a) is gated to GHEC / GHES ≥ 3.12. This organisation is on `free`.
   Changing plan is a **material financial commitment** and a Reserved Matter.
3. **`admin:org` grant and organisation ruleset creation** — I hold neither the scope nor the
   authority, and I made no attempt to obtain either.
4. **A designated repository** for the required workflow, with write access restricted at least as
   tightly as `main` here.
5. **Branch protection / ruleset on `main`** adding the required check. **Not applied.**
6. **A merge to the default branch** if the `workflow_run` shape is chosen (its workflow file must
   exist on the default branch).
7. **Independent review** of this design and of the prototype's controls, by a party other than its
   author, before any wiring.

---

## 8. Study-defect fixes (Task 5)

All applied on branch `atm-001-sec-103-b3c-oob-assurance`; the study commit `0247cde` is immutable
and untouched.

| # | Defect from the review | Fix |
|---|---|---|
| 1 | README claimed three `evidence/*.log` files that were never committed (only `reproduce-round9.sh` was) | `prototype/atm-001-sec-103/README.md` rewritten to list exactly what is on the branch; the three claims **dropped**; the one reproducible control log **filed** (`evidence/negative-controls.log`, re-run 2026-10-14, 9/9, with a provenance header); the two oracle `.log` files explicitly marked **not committed and not claimed**. **Root cause found and recorded:** `.gitignore` line 17 is `*.log`, so the evidence files were silently excluded from `git add` — the README was not merely optimistic, it described files git would never track. The B3-C evidence logs are filed as a **deliberate, scoped exception** (`git add -f`); `.gitignore` itself was **not** modified, so no repo-wide behaviour changed. |
| 2 | **HOLE A** — P4 pinned suite *identities*, not *content* | Study §3.1 added: base-named suites must execute **base content**; new **P5 — harness content provenance**; demonstrated by `C-A1`/`C-A2`/`M1` |
| 3 | **HOLE B** — trusted observer running `npm ci` against the PR lockfile executes PR `postinstall` in the trusted job | Study §3.1 added: all untrusted code including dependency installation runs only in the unprivileged container; demonstrated by `C-B1`/`M2`; §5.3 records the concrete step in the frozen workflow that must change |
| 4 | "The only bridge is the artefact" is literally false | Study §2.3 rewritten and the claim **withdrawn**; the `actions: read` jobs/logs/steps bridge is stated, with why it restores no enforcement |
| 5 | Cited required-checks URL now 404s | Study §2.2 citation replaced with the live `…/managing-rulesets/troubleshooting-rules#troubleshooting-required-status-checks` and its direct quotes; the withdrawn page's phrasings marked no-longer-verifiable instead of repeated; the 404 recorded |
| 6 | The reviewer's cleaner fourth provenance option was missing | Study §3 P1 now lists the **organisation ruleset "Require workflows to pass before merging"** as the preferred option, with its designated-repository setting and plan blocker; §7 escalation reworded; the reusable-SHA option annotated as content-only pinning |
| 7 | NC6 is a self-mutation and weaker than it reads; NC8–NC11 unimplemented | Study §8 restates NC6 as a self-mutation, not an adversary behaviour, and marks **NC8–NC11 UNIMPLEMENTED / NOT YET VERIFIED**; the B3-C prototype separates predicate mutations (`M1`,`M2`) from adversary-shaped controls |

---

## 9. Artefacts and provenance (Task 8)

* **Branch:** `atm-001-sec-103-b3c-oob-assurance` (local only; **not pushed**), based on
  `0247cde5140ed277fcc06cf517710a2646bd643e`.
* **Document:** this file.
* **Prototype:** `prototype/atm-001-sec-103-b3c/` — `observer.js`, `controls.js`,
  `manifest.txt`, `manifest-zero.txt`, the `base/` (`head-clean/`, `head/`, `head-del/`,
  `head-allzero/`) fixtures, and `evidence/`.
* **Study corrections:** `docs/ATM-001-SEC-103-TRUST-BOUNDARY-FEASIBILITY.md` and
  `prototype/atm-001-sec-103/README.md`.
* **Artefact commit:** `b664e162c68764bec1a61127506950caf7d544e9`, tree
  `fadd5a0565f026da46d7742959a4c34abd67c856` — the commit that introduced this document, the
  prototype, the study corrections and the filed evidence. This provenance note is a follow-up
  commit, exactly as the SEC-103 study recorded `cee0881…` in `0247cde…`; a commit cannot contain
  its own hash.
* **Frozen candidates:** unchanged. `52d9999fc003d5f4f2841abf587de557504d3812` (tree
  `255ee51a4855a1f3987089acde8272f8adf9c60e`) and
  `0247cde5140ed277fcc06cf517710a2646bd643e` (tree
  `670ce55cfca60e4819f1fb6dcd91ab576f8aea12`) are the same objects on this branch as before it
  existed, because this branch merely descends from the latter.

Reproduce (Node 22, Docker required):

```bash
/opt/homebrew/opt/node@22/bin/node prototype/atm-001-sec-103-b3c/controls.js --work /tmp/b3c-ctl
```

---

## 10. Limitations

1. **No live GitHub Actions run.** Every platform claim about plan gating, `pull_request_target`,
   `workflow_run`, OIDC claims and required-check matching is from documentation or read-only API
   metadata, not from an observed run.
2. **Org ruleset live state is `NOT DETERMINED`** (missing `admin:org`); only the indirect
   `rules/branches/main == []` observation supports "no ruleset applies today".
3. **P1 is not demonstrated locally.** The prototype's observer file lives in the commit under test;
   only the GitHub wiring can base-source it. This is the one property the local prototype cannot
   prove and it is stated, not hidden.
4. **The uid half is unverified on Linux.** Docker Desktop for macOS does not enforce host uid
   ownership across bind mounts; the demonstrated property is namespace isolation by *not mounting*
   the evidence. Linux uid semantics and the absence of `sudo` for the observed uid on hosted
   runners are `INFERRED`.
5. **Residual risk no CI mechanism removes:** code running inside the Node runner's process can in
   principle reach the runner's own stdout descriptor via `/proc` or patch the runner in-process and
   forge the aggregate. That is a strictly higher capability than the gate class in scope.
6. **The image is not pinned by digest** in the prototype (`node:22`); the design requires it.
7. **Fixture scale.** The prototype uses four base suites and synthetic subjects; it demonstrates
   the boundary's discrimination, not the real repository's suite inventory or its integration
   database fixtures.
8. **I did not self-approve.** This document is a draft for independent review. No control was
   wired, no settings were changed, and nothing was ratified, approved, merged or deployed.
