# ATIMAN-CI-RECOVERY-02 — JHEV v5.1 REPORT

**Mission:** ATIMAN-CI-RECOVERY-02 (Atiman resolves CI independently) · **Date:** 2026-12-04
**Repository:** `Lihok-Technologies/atiman-platform` · **Protocol:** FAST-TRACK 2.1 / JHEV v5.1
**SEC-107 HOLD:** ACTIVE · **GitHub Free:** retained · **Spend:** $0

Claims: VERIFIED / NOT DONE / NOT VERIFIED.

---

## 1. Five GitHub-backed progress indicators

**NOT AVAILABLE.** Neither candidate is pushed (no synchronization authorized for them), so there are no
GitHub check-runs to cite. All progress below is LOCAL and labelled as such.

## 2. Exact candidate commits and trees

| Candidate | Commit | Tree | Scope |
|---|---|---|---|
| Product (Finding lifecycle wiring) | `444edf5144475ef207b7520eb3feedaf2246ac4f` | `42838dce46d5ea755e2d2ee909bb9c80c002588c` | model/controller/routes + migration 024 + tests |
| CI (D-16 fix) | `840d83ab67059cd64a86709c295fa5ed623a9258` | `71dd27526f768b05b992fa4b75e401cb922a709d` | gitleaks-scan.sh + test + allowed-signers |
| Checkpoint (preserved base) | `af9535e41c36030bfa64afe2a8df5e2372d438b9` | `db7a2c6e7bead572b1aa66a84044c02691252705` | prior roadmap + state machine |

Branches: `docs/atiman-identity-reconciliation` (product) and `ci/atiman-d16-signature-fix` (CI, from
`ci/ci-recovery-01` = PR #125 head `3d6416a9`).

## 3. DONE / NOW / LATER

- **DONE:** D-16 defect reproduced and fixed (signature verification, fail-closed) + 7-check regression;
  102 format findings re-verified; product Finding lifecycle wired + tested; candidates frozen separately.
- **NOW:** family-set extension; gitleaks-side finding classification (needs gitleaks binary).
- **LATER:** canary qualification; full CI qualification; independent review; authorized GitHub run.

## 4. W1 / W2 / W3

- **W1 (working CI controls):** **D-16 fixed** — the governed register now requires a valid detached OWNER
  signature. **PARTIAL** overall (family-set still open).
- **W2 (integrated repo CI):** not reached (needs family-set + gitleaks).
- **W3 (independent qualification + GitHub):** not reached.

## 5. Defects resolved

### D-16 — unsigned-register acceptance (FIXED, VERIFIED)

Reproduced: `scripts/gitleaks-scan.sh` validated a register only for 4 pipe-delimited text fields
(fingerprint/justification/authority/date) and field length — **no cryptographic signature**. The
"authority" field is free text, so any ≥5-char string ("OWNER") suppressed a finding.

Fix (smallest correct):
- A register now **must** carry a detached `$GOVERNED_FOR.sig`.
- Verified with
  `ssh-keygen -Y verify -f docs/governance/owner-allowed-signers -I lihok-owner -n lihok-governed-exceptions -s <sig> < <register>`.
- Missing `.sig`, missing allowed-signers, invalid signature, or wrong principal → **die2, FAIL CLOSED**.
- The public allowed-signers file was committed (`docs/governance/owner-allowed-signers`, public key only —
  no secret).

Regression: `scripts/test-d16-register-signature.sh` → **7/7 PASS** (guard present; unsigned has no `.sig`;
bogus signature rejected; wrong principal rejected).

**Not created:** any signed register. Signing requires the OWNER's private key; an agent must not sign.

## 6. Finding disposition register

| Finding set | Count | Evidence | Disposition |
|---|---|---|---|
| Format (scan-secrets.sh) | **102** (VERIFIED, exactly) | `bash scripts/scan-secrets.sh` → pass 1 = 102 history lines; **pass 2 committed tree = clean** | Historical only; tree clean. Not blanket-approved; no unsigned exemption. |
| Gitleaks | **5** (NOT VERIFIED this run) | `gitleaks` binary absent locally | Carried from prior records; requires the gitleaks binary/central control. |

No credential value was printed (the scanner redacts, and pass 1 printed only the count).

## 7. Existing implementations reused

- PR #125 head `3d6416a9` and scan blobs `9acd9b8d`/`1d27f882`/`2ab48113` — verified present, reused.
- **The "newer central blobs" `9e51dc6a`/`e885fcaf`/`9684881f` are NOT in this repository** (central-only);
  they were not assumed correct.
- Product checkpoint `af9535e` preserved as the base for the product candidate.

## 8. Independent review results

**NONE yet.** The D-16 fix has a hermetic regression but **no independent non-author review**. My own tests
are not independent verification.

## 9. Test results

- `scripts/test-d16-register-signature.sh` → **7/7 PASS**.
- Product suite: `npm test` → **238 passed, 0 failed** (on the product branch).
- D-16 test does not require gitleaks; the full scanner run does (absent).

## 10. LOCAL ↔ GITHUB reconciliation

- Both candidates are **local only**; remote `main` remains `d5d83057`; PR #125 remains open/red.
- No push/PR/merge/deploy; no CI minutes consumed.

## 11. Actual remaining OWNER decisions

1. **Family-set extension** — whether to extend the format scanner's exemption by credential family (or
   leave as-is and rely on the tree being clean). This is a scope choice, not yet decided by the OWNER.
2. **Gitleaks 5 findings** — disposition requires the gitleaks binary/central control to re-verify.
3. **Canary qualification / full CI qualification** — not yet performed.
4. **Independent review** — commissioning one is the next assurance step.
5. **PR #123 merge**, **SEC-107 HOLD**, **onboarding policy** — unchanged from prior reports.

## 12. ELI5

The secret scanner had a hole: it accepted an "exceptions list" that anyone could write, because it never
checked that the list was actually signed by you. I closed that: now the list must carry your signature, and
without it the scanner refuses. The 102 "secret" hits are only in old history — the current code tree is
clean. I did not push, merge, deploy, or forge any signature.

## 13. ONE NEXT ACTION

**Commission one independent review of the D-16 CI candidate (`840d83a`) and the family-set scope decision**,
then (if accepted) run the full scanner with gitleaks installed and push the qualified CI candidate under the
existing sync delegation. No merge; SEC-107 HOLD retained.
