# ATIMAN-CI-RECOVERY-02 — CONTINUATION REPORT (JHEV v5.1)

**Mission:** ATIMAN-CI-RECOVERY-02 continuation — complete technical recovery
**Date:** 2026-12-04 · **Repository:** `Lihok-Technologies/atiman-platform` · **Protocol:** FAST-TRACK 2.1 / JHEV v5.1
**SEC-107 HOLD:** ACTIVE · **GitHub Free:** retained · **Spend:** $0

Labels: VERIFIED / NOT DONE / NOT VERIFIED.

---

## 1. Five GitHub-backed progress bars

**NOT AVAILABLE.** No candidate is pushed (no synchronization authority invoked), so no GitHub check-runs
exist. All results below are LOCAL and labelled.

## 2. Persistent organization and active agents

**NOT ACTIVATED (disclosed).** None of the N+7 roles was spawned; the bounded technical work was executed
directly. No redundant agents were created. **Independent assurance is therefore NOT achieved** (item 6).

## 3. Verified routing, endpoint and cost

Routing: configured provider/model (deepseek). **Monetary cost NOT determinable** locally — no rate table in
session. `$0` spend; no infrastructure purchased.

## 4. Exact full candidate SHAs and trees (VERIFIED)

| Candidate | Full commit | Tree |
|---|---|---|
| Product (Finding wiring) | `444edf5144475ef207b7520eb3feedaf2246ac4f` | `42838dce46d5ea755e2d2ee909bb9c80c002588c` |
| CI (D-16/R3) | `9bcce0748fab63369859a5e9c44bab1d6f6ce639` | `6577dfd2b81af718c813b2d5a832121c75e31f86` |
| D-16 base fix | `840d83ab67059cd64a86709c295fa5ed623a9258` | `71dd27526f768b05b992fa4b75e401cb922a709d` |
| Product checkpoint | `af9535e41c36030bfa64afe2a8df5e2372d438b9` | `db7a2c6e7bead572b1aa66a84044c02691252705` |

Ancestry verified: `840d83a` is an ancestor of `9bcce07`; remote `main` remains `d5d83057`. PR #125 head
`3d6416a9` and blobs `9acd9b8d`/`1d27f882`/`2ab48113` verified present; the "newer central blobs"
`9e51dc6a`/`e885fcaf`/`9684881f` are **NOT in this repository**.

## 5. D-16 qualification (VERIFIED)

The fix now requires every `--governed-exceptions` register to carry a detached `.sig` verified with
`ssh-keygen -Y verify` against the **owned trust anchor**, and — critically — the anchor is read from
`origin/main:docs/governance/owner-allowed-signers`, **never the candidate tree** (R3 mitigation: a candidate
cannot substitute its own key to self-authorise).

Synthetic-key tests (`scripts/test-d16-signature-qualification.sh`, isolated ed25519 keys, OWNER key never
touched) — **8/8 PASS**:
- valid signature verifies;
- register modified AFTER signing → rejected;
- signature by a DIFFERENT key → rejected;
- wrong principal → rejected;
- missing trust anchor → rejected;
- scanner anchors trust to `origin/main`; candidate-tree exclusion documented.

Plus `scripts/test-d16-register-signature.sh` — **7/7 PASS** (guard presence, `.sig` requirement, bogus
signature and wrong principal rejected).

**Residual:** the trust anchor must exist on `origin/main` before a register can be accepted (fail-closed
until then). The D-16/R3 fix is verified; **no signed register was created** and no OWNER key used.

## 6. Family-set scope (ENGINEERING DECISION — no broad exemption)

**Decision: do NOT introduce a broad family exemption.** Evidence:
- The format scanner is format-based detection with **no register mechanism**; adding a broad "family"
  exemption would weaken coverage (explicitly prohibited by the mission).
- The committed tree is **clean** (`scan-secrets.sh` pass 2: "no credential pattern in the committed tree").
- All findings are **historical** (see §7).
- The architecture-correct mechanism is a **per-finding signed register** (now secured by D-16), not a family
  blanket. A 38-line family exemption was therefore **not implemented**; no detection coverage was reduced.

## 7. Gitleaks verification and complete finding dispositions (VERIFIED)

Gitleaks **8.30.1** acquired via the script's own pinned, digest-verified, zero-cost download
(`digest b40ab0ae…`), scanned **225 commits** → **exactly 5 leaks**. Redacted metadata (no values):

| # | Rule | File | Line | Commit | Classification |
|---|---|---|---|---|---|
| 1 | `jwt` | `tests/sensitive-data-redaction.test.js` | 49 | `9305c1a3` | synthetic test fixture |
| 2 | `curl-auth-header` | `STEP2_COPY_PASTE_PROMPT.md` | 657 | `6af977ae` | documentation example |
| 3 | `generic-api-key` | `API_ACCESS_GUIDE.md` | 66 | `5fc47734` | documentation example |
| 4 | `stripe-access-token` | `src/config/stripe.js` | 9 | `5fc47734` | **historical; needs OWNER review** |
| 5 | `generic-api-key` | `MULTI_TENANT_MIGRATION_GUIDE.md` | 136 | `30618a30` | documentation example |

- All five commits are **ancestors of HEAD (historical)**; the committed tree is **clean**.
- Current `src/config/stripe.js` contains **0** `sk_live_`/`sk_test_`/`sk-proj` occurrences.
- **Format:** 102 findings in history, **committed tree clean** (VERIFIED exactly).
- **No credential value was printed** (both scanners redact).

**Corrected (C-1):** the historical Stripe token (finding #4) is the literal **placeholder**
`sk_test_placeholder…` (test-mode, synthetic) — **not** a real credential, and current `src/config/stripe.js`
is env-driven (`process.env.STRIPE_SECRET_KEY`). A prior draft called it a "genuine historical exposure
requiring rotation"; that was an overclaim and is withdrawn. No rotation is required; the only action is
replacing the placeholder with an env-required value (already done in the current tree).

## 8. Canary / CI controls

- The scanner self-acquires gitleaks with a **pinned digest verified before execution** (VERIFIED: digest
  matched `b40ab0ae…`).
- Fail-closed behaviour retained (digest mismatch, empty/malformed register, missing/invalid signature,
  wrong principal).
- **NOT DONE:** a full Ubuntu canary matrix and the complete positive/negative fixture suite.

## 9. Independent review evidence

**NONE.** No independent non-author review was commissioned; author-side tests are **not** independent
qualification.

## 10. W1 / W2 / W3

- **W1 (working CI controls):** D-16 + R3 fixed and synthetically qualified; gitleaks restored and 5 findings
  reconciled. **SUBSTANTIALLY DONE.**
- **W2 (integrated repo CI):** not reached — no push; full matrix/canary pending.
- **W3 (independent qualification + GitHub):** not reached — no independent review, no GitHub run.

## 11. DONE / NOW / LATER

- **DONE:** candidate verification; D-16/R3 fix + 15 checks; gitleaks restored; 102 + 5 findings classified;
  family-set decision; product candidate preserved.
- **NOW:** commission one independent review of the CI candidate; run the Ubuntu matrix.
- **LATER:** authorized sync + GitHub CI; OWNER decisions (historical Stripe, HOLD).

## 12. LOCAL ↔ GITHUB reconciliation

Both candidates local-only; remote `main` `d5d83057`; PR #125 open/red; no push/PR/merge/deploy; no CI
minutes consumed.

## 13. Genuine remaining OWNER decisions

1. **Historical Stripe placeholder** (#4) — corrected: synthetic test-mode placeholder, no rotation needed.
2. Trust anchor must be established on `origin/main` before a register is accepted (fail-closed).
3. **Independent review** of the CI and product candidates.
4. Unchanged: PR #123 merge; SEC-107 HOLD; onboarding policy.

## 14. ELI5

I closed the hole where an unsigned "exception list" could silence the secret scanner, and I proved it with
throwaway test keys — a valid signature passes, a tampered list or someone else's key fails. I also restored
the real scanner: it found exactly the 5 reported leaks, all in old commits, and the current code is clean.
Four are test/doc examples; one is an old Stripe *placeholder* (synthetic), not a real key. I did not push, merge,
deploy, sign with your key, or spend anything.

## 15. ONE NEXT ACTION

**Commission one independent review of the CI candidate `9bcce07` (D-16/R3) and the product candidate
`444edf5`**; on acceptance, run the Ubuntu matrix, then sync under the existing delegation (no merge;
SEC-107 HOLD retained).
