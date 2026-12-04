# ATIMAN — FINAL TECHNICAL QUALIFICATION REPORT (JHEV v5.1)

**Mission:** ATIMAN-CI-RECOVERY-02 (final technical qualification) · **Date:** 2026-12-04
**Repository:** `Lihok-Technologies/atiman-platform` · **Protocol:** FAST-TRACK 2.1 / JHEV v5.1
**SEC-107 HOLD:** ACTIVE · **GitHub Free:** retained · **Spend:** $0

Labels: VERIFIED / NOT DONE / NOT VERIFIED / RESIDUAL.

---

## 1. Five GitHub-backed progress bars

**NOT AVAILABLE.** Neither candidate is pushed (no synchronization invoked), so no GitHub check-runs exist.
All results are LOCAL.

## 2. Persistent organization and active agents

The **four independent specialist reviewers** (Security, Regression, Quality, Evidence) were activated as
fresh non-author contexts and reviewed **both** candidates. No N milestone-owner agents were spawned (the
bounded work did not need them); that reduction is disclosed, not hidden. **Independent review is therefore
AUTHOR-SIDE-REVIEWED, not VUDA/LCQE** — the reviewers themselves declared mission independence PENDING.

## 3. Verified routing and cost

Configured provider/model (deepseek). Monetary cost **not determinable** locally; `$0` spent; no CI minutes
consumed.

## 4. Exact full candidate SHAs and trees (VERIFIED)

| Candidate | Full commit | Tree |
|---|---|---|
| Product (Finding lifecycle) | `3b5c755a5e6a22e38571cc1b2f983b993011b991` | `3e1bd4898d8a09fb82ebae5c0cdcd12f050eb63a` |
| CI (D-16/R3) | `f56292fcab55bd404aaed3bff57e4c19c5e873b4` | `62f14c2acbc6cf0a2fcb05f6431b3b08f45513bb` |
| Product original | `444edf5144475ef207b7520eb3feedaf2246ac4f` | `42838dce46d5ea755e2d2ee909bb9c80c002588c` |
| Checkpoint | `af9535e41c36030bfa64afe2a8df5e2372d438b9` | `db7a2c6e7bead572b1aa66a84044c02691252705` |

Remote `main` remains `d5d83057619a6b4fc2377ced58156faa9bcb16c2`. **Correction (evidence reviewer):** the
mission brief paired `9bcce07` with tree `71dd2752`; the correct pair is `9bcce07`/`6577dfd2`, and
`840d83a`/`71dd2752`.

## 5. Ubuntu canary matrix (VERIFIED on Ubuntu 24.04.5)

Run in `ia-canary-linux` (Ubuntu 24.04.5, amd64, zero-cost local image):
- `test-d16-register-signature.sh` → **7/7 PASS**.
- `test-d16-signature-qualification.sh` → **8/8 PASS** (valid verifies; modified rejected; wrong-key
  rejected; wrong-principal rejected; missing-anchor rejected; base-anchoring confirmed).
- `gitleaks-scan.sh` → gitleaks **8.30.1**, digest verified, 227 commits, **5 leaks** (consistent).
- macOS also: 7/7 + 8/8 + 5.

## 6. D-16/R3 independent qualification

- **Security reviewer: PASS (conditional)** — unsigned/invalid/wrong-principal/missing-anchor all fail
  closed end-to-end; public key is `lihok-owner`.
- **Fixed C2 (env override)**: `OWNER_ALLOWED_SIGNERS` override removed; the anchor is **always**
  `origin/main`, so neither tree nor env can substitute it.
- **Fixed C3 (vacuous test)**: the wrong-key test now removes the stale `.sig` first, so the attacker
  signature is genuinely produced and rejected.
- **C1 (red gate) — RESIDUAL, correctly fail-closed**: the new blocking secret-scan job is red on the
  historical 102/5. That is **honest fail-closed**, not a defect to silence; greening it requires OWNER
  disposition of the history or a signed register (not created).
- **H1 (verifier candidate-controlled) — RESIDUAL**: the workflow runs `scripts/gitleaks-scan.sh` from the
  candidate checkout, so a candidate could edit the verifier. Mitigation requires a base-pinned verifier or
  an org-level required workflow (OWNER/admin action).

## 7. Trust-anchor bootstrap procedure (smallest secure)

1. Commit `docs/governance/owner-allowed-signers` **to `main`** first (public ed25519 key, principal
   `lihok-owner`).
2. The scanner reads that anchor from `origin/main` (already implemented).
3. Because the anchor is absent on today's `origin/main`, the governed-exceptions path **fails closed**
   until step 1 lands — safe direction, not exercisable yet.
4. To remove the H1 residual: make the **verifier** base-pinned (or a required workflow), so a candidate
   cannot edit the checker.

## 8. Complete finding dispositions (VERIFIED)

| Set | Count | Disposition |
|---|---|---|
| Format | **102** | history-only; committed tree **clean** (case-insensitive+ignore-binary count reproduced exactly) |
| Gitleaks | **5** | all synthetic (see below) |

| # | Rule | File | Disposition |
|---|---|---|---|
| 1 | jwt | tests/sensitive-data-redaction.test.js | synthetic test fixture |
| 2 | curl-auth-header | STEP2_COPY_PASTE_PROMPT.md | documentation example |
| 3 | generic-api-key | API_ACCESS_GUIDE.md | documentation example |
| 4 | stripe-access-token | src/config/stripe.js | **`sk_test_placeholder…` — synthetic** (corrected) |
| 5 | generic-api-key | MULTI_TENANT_MIGRATION_GUIDE.md | documentation example |

No credential value printed. Current `stripe.js` is env-driven; 0 live/test key patterns in the tree.

## 9. Product qualification (defects found → fixed)

Reviewers found a **blocking migration defect**, now fixed:
- **P1 (BLOCKER, fixed)**: composite FK required `UNIQUE (id, organization_id)`; added idempotently.
  **Verified in real PostgreSQL 16**: 024 applies cleanly; FKs all `ON DELETE RESTRICT`.
- **P3 (broken, fixed)**: `ON DELETE CASCADE` contradicted the append-only trigger → changed to RESTRICT.
- **P4 (fixed)**: legacy states `notified`/`in_progress` now enter assessment; `cancelled` terminal.
- **P5 (fixed)**: `actorUserId`/`from` bound after the body spread; disposition derived from the validated
  state; closure `outcome` persisted.

**Fix commit:** `3b5c755` / tree `3e1bd489`; `npm test` **238/238 pass**; 14/14 lifecycle tests pass.

**Residual (disclosed, not fixed):**
- **P2 HIGH**: the legacy `PATCH /:id/status`, `POST /` and SAP link still write status without a lifecycle
  event → the audit is not the *only* write path. Requires routing the legacy paths through the lifecycle.
- **P6 MEDIUM**: no DB/integration test for `transitionFinding`; the post-commit read holds a second
  pooled connection.
- **P7 LOW**: `conname`-only constraint check.
- **P8**: the "OWNER APPROVED" records are agent-authored markdown — **NOT VERIFIED** as OWNER-attributable.

## 10. LOCAL ↔ GITHUB reconciliation

Both candidates local-only; no remote-tracking ref contains them; remote `main` `d5d83057`; no push/PR/
merge/deploy; no CI minutes.

## 11. W1 / W2 / W3

- **W1:** D-16/R3 fixed and qualified (Ubuntu); scanner restored; findings classified; product migration
  fixed. **SUBSTANTIALLY DONE.**
- **W2:** not reached (no push; history gate correctly red; verifier residual).
- **W3:** not reached (no GitHub run; reviews are non-VUDA).

## 12. DONE / NOW / LATER

- **DONE:** candidate verification; 4 independent reviews; Ubuntu matrix; D-16/R3 + C2/C3 fixes; finding
  dispositions; product P1/P3/P4/P5 fixes + PG verification; Stripe correction.
- **NOW:** product P2 (legacy write-path audit); wire D-16 tests into CI; base-pin the verifier.
- **LATER:** OWNER dispositions (history, anchor on main, HOLD); authorized sync.

## 13. Genuine remaining OWNER decisions (consolidated)

1. **Adopt `ATIMAN-ROADMAP-AUTH-01` as an OWNER-attributable instrument** (the current records are
   agent-authored; treat as PROPOSED until signed).
2. **Commit the trust anchor to `main`** (and authorize a base-pinned/required verifier for H1).
3. **Disposition the 102+5 historical findings** or sign a register (the red gate needs this to green).
4. **Authorize independent (VUDA/LCQE) review** — the four reviews here are non-VUDA.
5. **Product P2**: decide whether to route legacy status writes through the lifecycle.
6. Unchanged: PR #123 merge; SEC-107 HOLD; onboarding policy.

## 14. ELI5

I closed the "unsigned exception list" hole and proved it on both macOS and Ubuntu with throwaway keys. I
restored the real scanner: 5 historical leaks, all placeholders/docs/tests, and the current code is clean.
The four independent reviewers then caught a real bug in my database migration — a missing unique
constraint that would have stopped it applying — which I fixed and proved against a real PostgreSQL. What
remains is not more code: it is your decisions (sign the anchor/roadmap, disposition the old findings, and
authorize a formal independent review).

## 15. ONE NEXT ACTION

**OWNER: sign the consolidated decision package** (roadmap instrument, anchor-on-main, history disposition,
formal independent review). On signature, the CI gate can green legitimately and the qualified candidates
(`f56292f`, `3b5c755`) can be synced under existing authority — no merge.
