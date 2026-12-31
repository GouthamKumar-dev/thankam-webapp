# Phase 2D.5.3B — Canonicalization and Integrity Specification

## 1. Canonicalization (`CANONICAL_JSON_V1`) & Safe JSON Boundary
Implemented in `canonicalSerialize()` and `assertSafeStoredJson()` (`apps/api/src/modules/quotations/agreement-snapshot-integrity.ts`):
- Plain-object keys sorted deterministically by UTF-16 code unit (`a < b ? -1 : a > b ? 1 : 0`).
- Array element ordering preserved; uses `Object.getOwnPropertyNames` and `Object.getOwnPropertyDescriptor` to reject sparse arrays, inherited array indices, array getters/setters, unexpected array properties, Symbol keys, non-enumerable own properties, object accessors, `-0` normalized to `0`, `undefined`, `NaN`, `Infinity`, `BigInt`, functions, cycles, depth `> 32`, and `__proto__`/`constructor`/`prototype`.
- Limitation: JavaScript `Proxy` objects cannot be universally distinguished from plain objects without invoking traps.

## 2. Exact Stored-Payload Hashing & Verification (`B-07`)
- `verifyAgreementSnapshotV2()` runs `assertSafeStoredJson(snapshot)`, validates envelope/integrity metadata, hashes the **exact stored `snapshot.payload`** BEFORE any reconstruction, then validates schema/semantics/terms and verifies `canonicalSerialize(reconstructed) === exactStoredCanonical`.
- HTML/PDF artifact helpers (`verifyHtmlArtifactIntegrity`, `verifyPdfArtifactIntegrity`) hash exact UTF-8 HTML / binary PDF bytes without normalization.
