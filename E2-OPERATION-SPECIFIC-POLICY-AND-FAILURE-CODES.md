# E2 Supporting Report — Operation-Specific Policy & Failure Codes

Evidence files: [operation-integrity-requirements.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/operation-integrity-requirements.json), [operation-integrity-matrix-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/operation-integrity-matrix-results.json) (`300/300` cases), [integrity-failure-category-register.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/integrity-failure-category-register.json) (`25` deterministic codes).

## 1. Exhaustive Operation Matrix

| Operation | Snapshot | HTML | PDF | Mutation Initiated Check | Candidate Issuance |
|---|---|---|---|---|---|
| `RETRIEVE_HTML` | Required (V1/V2) | Required | Not required | No | No |
| `RETRIEVE_PDF` | Required (V1/V2) | Not required | Required | No | No |
| `EMAIL_PDF` | Required (V1/V2) | Not required | Required | No | No |
| `ACCEPT_AGREEMENT` | Required (V1/V2) | Required | Required | Yes | No |
| `REJECT_AGREEMENT` | Required (V1/V2) | Required | Required | Yes | No |
| `VERIFY_NEW_ISSUANCE` | Required (V1/V2) | Required | Required | No (`NOT_INITIATED`/`REJECTED`) | Yes |

- Unknown operations fail closed immediately with `AGREEMENT_OPERATION_UNSUPPORTED`.
- Evaluation order: operation check -> lifecycle classification -> revision identity/ownership -> snapshot verification -> required artifact checks (plus optional `inspectAllForDiagnostics` reported strictly in `diagnosticFailureCodes` without blocking valid operations).

## 2. Deterministic Failure Codes (`25`, Ready for Future HTTP 409 Mapping `E-BP-01`)
`AGREEMENT_STATE_INCONSISTENT`, `AGREEMENT_REVISION_INVENTORY_UNAVAILABLE`, `AGREEMENT_HISTORICAL_ORIGINAL_MISSING`, `AGREEMENT_REVISION_MISSING`, `AGREEMENT_REVISION_IDENTITY_MISMATCH`, `AGREEMENT_REVISION_OWNERSHIP_MISMATCH`, `AGREEMENT_COMMERCIAL_VERSION_MISMATCH`, `AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT`, `AGREEMENT_SNAPSHOT_MISSING`, `AGREEMENT_SNAPSHOT_INVALID`, `AGREEMENT_SNAPSHOT_VERSION_UNSUPPORTED`, `AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH`, `AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH`, `AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE`, `AGREEMENT_HTML_MISSING`, `AGREEMENT_HTML_EMPTY`, `AGREEMENT_HTML_CHECKSUM_MISSING`, `AGREEMENT_HTML_CHECKSUM_MALFORMED`, `AGREEMENT_HTML_CHECKSUM_MISMATCH`, `AGREEMENT_PDF_MISSING`, `AGREEMENT_PDF_EMPTY`, `AGREEMENT_PDF_CHECKSUM_MISSING`, `AGREEMENT_PDF_CHECKSUM_MALFORMED`, `AGREEMENT_PDF_CHECKSUM_MISMATCH`, `AGREEMENT_OPERATION_UNSUPPORTED`.
