# ASCPT Firestore Runtime Audit Analyzer (Phase 2)

An offline, read-only Python analysis tool for examining exported ASCPT Cloud Firestore runtime audit logs (`ascpt-firestore-audit-*.json`).

## Core Mission & Safety Guarantees

- **Analysis-Only:** Performs zero Firestore network operations, zero database writes, and zero modifications to application runtime behavior.
- **Dependency-Free:** Built strictly with the Python 3 standard library (`json`, `sys`, `os`, `argparse`, `datetime`, `collections`, `typing`, `pathlib`, `unittest`).
- **Evidence-Based:** Distinguishes application-level observed document counts from actual Firebase billing reads. Avoids subjective scoring or unverified performance claims.

---

## Installation & Requirements

- Python 3.8+ (Tested on Python 3.11)
- Zero external package dependencies.

---

## CLI Usage

### 1. Basic Single Session Analysis
```bash
python3 tools/firestore-audit/analyze.py audit-session.json
```

### 2. Cold Start vs. Warm Start Comparison (Recommended)
```bash
python3 tools/firestore-audit/analyze.py \
  --cold ascpt-firestore-audit-2026-09-30T04-03-24-502Z.json \
  --warm ascpt-firestore-audit-2026-09-30T04-08-02-667Z.json
```

### 3. Custom Output Files & Time Window
```bash
python3 tools/firestore-audit/analyze.py file1.json file2.json \
  --label "Cold Start" --label "Warm Start" \
  --duplicate-window-ms 1000 \
  --output-report firestore-audit-report.md \
  --output-json firestore-audit-analysis.json
```

---

## Generated Artifacts

1. **`firestore-audit-report.md`**: Comprehensive 16-section human-readable Markdown audit report covering:
   - Executive Summary
   - Test Sessions
   - Overall Metrics
   - Cold vs Warm Comparison
   - Top Read Sources
   - Duplicate Candidates
   - Cache Effectiveness Findings
   - Listener Lifecycle Analysis
   - Startup Burst Analysis
   - Role Analysis
   - Screen Analysis
   - Caller Analysis
   - Confirmed Facts
   - Investigations Required
   - What Cannot Be Determined From This Audit
   - Recommended Next Investigation Steps

2. **`firestore-audit-analysis.json`**: Machine-readable JSON structured data for programmatic evaluation.

---

## Key Classifications & Terminology

- **Observed Returned Documents (`documentCount`)**: The number of documents delivered to the application JavaScript layer by the Firebase SDK. This is NOT synonymous with Firebase billing reads because local IndexedDB cache hits deliver documents with identical counts while incurring zero server billing reads.
- **`DUPLICATE CANDIDATE`**: Two or more identical application-level read signatures (`operation`, `sdkMethod`, `firestorePath`, `caller`, `currentScreen`, `role`, `documentCount`) occurring within the configured time window (default 1000 ms).
- **`CACHE EFFECTIVENESS INVESTIGATION`**: Reads that still execute at the application level on Warm Start despite data having been retrieved during Cold Start. Indicates an investigation is needed into whether the query hit IndexedDB cache or the network.
- **`LISTENER LIFECYCLE INVESTIGATION`**: Unclosed listeners, rapid attach/unsubscribe churn, or multiple concurrent listeners on the same Firestore path.

---

## Running Automated Tests

```bash
python3 -m unittest discover tools/firestore-audit/tests
```
