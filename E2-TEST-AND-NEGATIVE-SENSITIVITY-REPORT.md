# E2 Supporting Report — Pure Unit Tests, Fixtures & Negative Sensitivity

Evidence files: [controlled-fixture-manifest.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/controlled-fixture-manifest.json), [negative-sensitivity-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/negative-sensitivity-results.json), [input-immutability-verification.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/input-immutability-verification.json).

## 1. Controlled Fictional Fixtures (`8/8` Verified)
Reused read-only C+/D+ V2 `agreement-complete-event-244125` artifacts plus controlled fictional V1/draft fixtures:
- `E2-V1-VALID`: `ISSUED_REVISION_PRESENT` (`HISTORICAL_V1_COMPATIBLE`, HTML `VERIFIED`).
- `E2-V2-VALID`: `ISSUED_REVISION_PRESENT` (`V2_REVISION_BOUND_VERIFIED`, `ACCEPT_AGREEMENT` permitted).
- `E2-PDF-CORRUPTED`: `RETRIEVE_HTML` permitted even when PDF is corrupted (`pdf: NOT_CHECKED`).
- `E2-HTML-CORRUPTED`: `RETRIEVE_PDF` / `EMAIL_PDF` permitted even when HTML is corrupted (`html: NOT_CHECKED`).
- `E2-SNAPSHOT-TAMPERED`: Blocked across all protected operations.
- `E2-HISTORICAL-MISSING`: `MISSING_HISTORICAL_ORIGINAL` (`draftPreviewEligible: false`).
- `E2-ACCEPTED-INCONSISTENT`: `INCONSISTENT_AGREEMENT_STATE` (contradictory active vs accepted IDs).
- `E2-GENUINE-DRAFT`: `GENUINE_DRAFT_PREVIEW` (`draftPreviewEligible: true`, `issuedArtifactVerified: false`, `ACCEPT_AGREEMENT` blocked).

## 2. Isolated Negative Sensitivity (`8/8`) & Immutability
Every isolated mutation (`NEG-01` HTML 1-char tamper, `NEG-02` PDF 1-byte tamper, `NEG-03` V2 payload tamper stale hash, `NEG-04` V2 semantic tamper with recomputed SHA-256, `NEG-05` trusted context mismatch, `NEG-06` `acceptedAgreementId` mismatch, `NEG-07` missing HTML checksum, `NEG-08` missing PDF for rejection) rejected with `permitted: false` and the exact intended failure code. Deep-frozen snapshots and raw HTML/PDF SHA-256 digests remained identical before and after evaluation.
