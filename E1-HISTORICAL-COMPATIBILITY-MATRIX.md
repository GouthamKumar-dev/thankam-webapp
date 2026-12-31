# E1 Supporting Audit — Historical Compatibility Decision Matrix

Machine-readable export: [historical-compatibility-decision-matrix.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/historical-compatibility-decision-matrix.json) (`32` scenarios across Snapshot, Artifact, and Lifecycle categories).

| Group | Scenario | Current Observed Behavior | Approved Target Behavior | Checkpoint |
|---|---|---|---|---|
| **SNAPSHOT** | Valid historical V1 snapshot | Disconnected (`snapshot.presentation` read raw) | `readAgreementSnapshot()` -> `LEGACY_SNAPSHOT_WITHOUT_CHECKSUM` | E.2 / E.3 |
| **SNAPSHOT** | V1 with unavailable context | `readAgreementSnapshot()` marks `UNAVAILABLE_HISTORICAL` | Compatible read without inventing fields | E.2 / E.3 |
| **SNAPSHOT** | Malformed V1 / V2 / Unsupported / Missing | Unchecked at runtime; V2 downgrade blocked in reader | Fail closed (`INVALID_SNAPSHOT_STRUCTURE` / `UNSUPPORTED_SNAPSHOT_VERSION`) | E.2 / E.3 |
| **SNAPSHOT** | Valid V2 + complete context | Verified in tests; disconnected in service | `SNAPSHOT_CHECKSUM_VERIFIED` + `contextVerification=VERIFIED` | E.2–E.4 |
| **SNAPSHOT** | V2 payload checksum or context mismatch | Unchecked in service | Fail closed (`SNAPSHOT_CHECKSUM_MISMATCH` / `*_MISMATCH`) | E.2–E.4 |
| **ARTIFACT** | Valid HTML & PDF with valid SHA-256 | Returned without checking hashes | Verified via `verifyHtmlArtifactIntegrity` / `verifyPdfArtifactIntegrity` | E.2 / E.3 |
| **ARTIFACT** | Missing / Empty / Checksum Missing / Malformed / Mismatch | Served/copied unchecked (`acceptedDocumentSha256` copies raw) | Fail closed (`ARTIFACT_MISSING` / `CHECKSUM_MISSING` / `CHECKSUM_MALFORMED` / `CHECKSUM_MISMATCH`) | E.2–E.4 |
| **LIFECYCLE** | Genuine never-issued draft | Admin renders live; Portal blocks | Allowed when `NOT_INITIATED` + `0` revisions + no acceptance/update markers | E.3 |
| **LIFECYCLE** | Initiated/Accepted with missing revision (`activeAgreementId=null`) | Admin **regenerates live** (`E1-RETRIEVAL-002`) | Fail closed (`MISSING_HISTORICAL_ORIGINAL`, no live render) | E.3 |
| **LIFECYCLE** | Rejected / Reissued revisions | Rejected revision preserved; re-init adds new UUID | Preserved untouched; verified retrieval | E.3 / E.4 |
| **LIFECYCLE** | Accepted agreement retrieval (`acceptedAgreementId` vs `activeAgreementId`) | Queries `activeAgreementId` ignoring `acceptedAgreementId` | Select `acceptedAgreementId` when `ACCEPTED`; fail closed on mismatch | E.3 / E.4 |
| **LIFECYCLE** | Incomplete acceptance evidence / Cross-customer / Stale ID | Stale ID `409`; Cross-customer `404`; evidence unchecked | Fail closed (`INCONSISTENT_AGREEMENT_STATE`, `409`, `404`) | E.3 / E.4 |
