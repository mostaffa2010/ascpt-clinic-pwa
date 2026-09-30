"""
Unit tests for ASCPT Firestore Runtime Audit Analyzer (Phase 2).
Uses Python standard-library unittest only.
"""

import json
import os
import tempfile
import unittest
from pathlib import Path

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyze import (
    AuditEvent,
    SessionAnalysis,
    analyze_session_events,
    compare_cold_and_warm,
    generate_markdown_report,
    load_audit_file,
    parse_iso_timestamp,
    run_analysis,
)


class TestFirestoreAuditAnalyzer(unittest.TestCase):
    def setUp(self):
        self.maxDiff = None
        self.sample_cold_events = [
            {
                "timestamp": "2026-09-30T04:03:24.100Z",
                "eventId": "evt_1",
                "sessionId": "sess_cold",
                "role": "admin",
                "operation": "READ",
                "sdkMethod": "getDocs",
                "firestorePath": "patients",
                "documentCount": 95,
                "caller": "db.js:FirestoreDatabaseService.getPatients",
                "currentScreen": "dashboard",
                "listenerId": None,
                "listenerEventType": None,
            },
            {
                "timestamp": "2026-09-30T04:03:24.609Z",
                "eventId": "evt_2",
                "sessionId": "sess_cold",
                "role": "admin",
                "operation": "READ",
                "sdkMethod": "getDocs",
                "firestorePath": "patients",
                "documentCount": 95,
                "caller": "db.js:FirestoreDatabaseService.getPatients",
                "currentScreen": "dashboard",
                "listenerId": None,
                "listenerEventType": None,
            },
            {
                "timestamp": "2026-09-30T04:03:25.000Z",
                "eventId": "evt_3",
                "sessionId": "sess_cold",
                "role": "admin",
                "operation": "LISTENER_ATTACH",
                "sdkMethod": "onSnapshot",
                "firestorePath": "users/u_101/notifications",
                "documentCount": None,
                "caller": "notifications.js:NotificationsManager.init",
                "currentScreen": "dashboard",
                "listenerId": "lis_1",
                "listenerEventType": "ATTACH",
            },
            {
                "timestamp": "2026-09-30T04:03:25.100Z",
                "eventId": "evt_4",
                "sessionId": "sess_cold",
                "role": "admin",
                "operation": "LISTENER_INITIAL_SNAPSHOT",
                "sdkMethod": "onSnapshot",
                "firestorePath": "users/u_101/notifications",
                "documentCount": 2,
                "caller": "notifications.js:NotificationsManager.init",
                "currentScreen": "dashboard",
                "listenerId": "lis_1",
                "listenerEventType": "INITIAL_SNAPSHOT",
            },
            {
                "timestamp": "2026-09-30T04:03:26.000Z",
                "eventId": "evt_5",
                "sessionId": "sess_cold",
                "role": "admin",
                "operation": "LISTENER_UNSUBSCRIBE",
                "sdkMethod": "onSnapshot",
                "firestorePath": "users/u_101/notifications",
                "documentCount": None,
                "caller": "notifications.js:NotificationsManager.init",
                "currentScreen": "dashboard",
                "listenerId": "lis_1",
                "listenerEventType": "UNSUBSCRIBE",
            },
            {
                "timestamp": "2026-09-30T04:03:26.200Z",
                "eventId": "evt_6",
                "sessionId": "sess_cold",
                "role": "admin",
                "operation": "LISTENER_ATTACH",
                "sdkMethod": "onSnapshot",
                "firestorePath": "users/u_101/notifications",
                "documentCount": None,
                "caller": "notifications.js:NotificationsManager.init",
                "currentScreen": "dashboard",
                "listenerId": "lis_2",
                "listenerEventType": "ATTACH",
            },
        ]

        self.sample_warm_events = [
            {
                "timestamp": "2026-09-30T04:08:02.100Z",
                "eventId": "evt_w1",
                "sessionId": "sess_warm",
                "role": "admin",
                "operation": "READ",
                "sdkMethod": "getDocs",
                "firestorePath": "patients",
                "documentCount": 95,
                "caller": "db.js:FirestoreDatabaseService.getPatients",
                "currentScreen": "dashboard",
                "listenerId": None,
                "listenerEventType": None,
            },
            {
                "timestamp": "2026-09-30T04:08:02.300Z",
                "eventId": "evt_w2",
                "sessionId": "sess_warm",
                "role": "admin",
                "operation": "READ",
                "sdkMethod": "getDoc",
                "firestorePath": "clinical_options/general",
                "documentCount": 0,
                "caller": "db.js:FirestoreDatabaseService.getClinicalOptions",
                "currentScreen": "dashboard",
                "listenerId": None,
                "listenerEventType": None,
            },
        ]

    # 1. JSON loading
    def test_json_loading(self):
        with tempfile.NamedTemporaryFile("w", delete=False, suffix=".json") as tmp:
            json.dump(self.sample_cold_events, tmp)
            tmp_path = tmp.name

        try:
            events = load_audit_file(tmp_path)
            self.assertEqual(len(events), 6)
            self.assertEqual(events[0].firestore_path, "patients")
            self.assertEqual(events[0].document_count, 95)
        finally:
            os.remove(tmp_path)

    # 2. Empty event list
    def test_empty_event_list(self):
        with tempfile.NamedTemporaryFile("w", delete=False, suffix=".json") as tmp:
            json.dump([], tmp)
            tmp_path = tmp.name

        try:
            events = load_audit_file(tmp_path)
            analysis = analyze_session_events(events, tmp_path, "Empty Session")
            self.assertEqual(analysis.total_events, 0)
            self.assertEqual(analysis.read_calls_count, 0)
            self.assertEqual(analysis.total_documents_observed, 0)
            self.assertEqual(len(analysis.duplicate_candidates), 0)
            self.assertEqual(len(analysis.listeners), 0)
        finally:
            os.remove(tmp_path)

    # 3. READ aggregation
    def test_read_aggregation(self):
        events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        analysis = analyze_session_events(events, "mock.json", "Cold Start")
        self.assertEqual(analysis.read_calls_count, 2)
        self.assertIn("patients", analysis.by_path)
        self.assertEqual(analysis.by_path["patients"]["read_calls"], 2)

    # 4. documentCount aggregation
    def test_document_count_aggregation(self):
        events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        analysis = analyze_session_events(events, "mock.json", "Cold Start")
        # 95 + 95 (reads) + 2 (initial snapshot) = 192
        self.assertEqual(analysis.total_documents_observed, 192)

    # 5. Duplicate detection
    def test_duplicate_detection(self):
        events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        analysis = analyze_session_events(events, "mock.json", "Cold Start", duplicate_window_ms=1000.0)
        self.assertEqual(len(analysis.duplicate_candidates), 1)
        dup = analysis.duplicate_candidates[0]
        self.assertEqual(dup.firestore_path, "patients")
        self.assertEqual(dup.calls, 2)
        self.assertEqual(dup.document_count, 95)
        self.assertEqual(dup.classification, "DUPLICATE CANDIDATE")
        self.assertAlmostEqual(dup.time_difference_ms, 509.0, delta=1.0)
        self.assertEqual(dup.billing_status, "NOT VERIFIED")

    # 6. Duplicate time-window behavior
    def test_duplicate_time_window_behavior(self):
        events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        # Window smaller than 509 ms should not flag it as duplicate
        analysis_strict = analyze_session_events(events, "mock.json", "Cold Start", duplicate_window_ms=200.0)
        self.assertEqual(len(analysis_strict.duplicate_candidates), 0)

        # Window larger than 509 ms should flag it
        analysis_lenient = analyze_session_events(events, "mock.json", "Cold Start", duplicate_window_ms=1000.0)
        self.assertEqual(len(analysis_lenient.duplicate_candidates), 1)

    # 7. Listener lifecycle
    def test_listener_lifecycle(self):
        events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        analysis = analyze_session_events(events, "mock.json", "Cold Start")
        self.assertIn("lis_1", analysis.listeners)
        l1 = analysis.listeners["lis_1"]
        self.assertEqual(l1.attach_count, 1)
        self.assertEqual(l1.initial_snapshot_count, 1)
        self.assertEqual(l1.unsubscribe_count, 1)
        self.assertFalse(l1.is_active_at_end)
        self.assertEqual(l1.documents_observed, 2)
        self.assertEqual(l1.lifetime_ms, 1000.0)

    # 8. Attach / unsubscribe detection & churn
    def test_attach_unsubscribe_and_churn(self):
        events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        analysis = analyze_session_events(events, "mock.json", "Cold Start")
        self.assertIn("lis_2", analysis.listeners)
        l2 = analysis.listeners["lis_2"]
        self.assertTrue(l2.is_active_at_end)

        # Churn detection between lis_1 and lis_2 (gap is 200 ms)
        self.assertEqual(len(analysis.listener_lifecycle_investigations), 1)
        inv = analysis.listener_lifecycle_investigations[0]
        self.assertEqual(inv["classification"], "LISTENER LIFECYCLE INVESTIGATION")
        self.assertEqual(inv["first_listener_id"], "lis_1")
        self.assertEqual(inv["second_listener_id"], "lis_2")
        self.assertAlmostEqual(inv["gap_ms"], 200.0, delta=1.0)

    # 9. Cold vs Warm comparison
    def test_cold_vs_warm_comparison(self):
        c_events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        w_events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_warm_events)]

        c_analysis = analyze_session_events(c_events, "cold.json", "Cold Start")
        w_analysis = analyze_session_events(w_events, "warm.json", "Warm Start")

        comparison = compare_cold_and_warm(c_analysis, w_analysis)
        self.assertEqual(comparison.total_cold_reads, 2)
        self.assertEqual(comparison.total_warm_reads, 2)

        patients_comp = next((x for x in comparison.path_comparisons if x.path == "patients"), None)
        self.assertIsNotNone(patients_comp)
        self.assertEqual(patients_comp.cold_calls, 2)
        self.assertEqual(patients_comp.warm_calls, 1)
        self.assertEqual(patients_comp.classification, "CACHE EFFECTIVENESS INVESTIGATION")

        # Cache findings list verification
        cache_paths = [cf["path"] for cf in comparison.cache_effectiveness_findings]
        self.assertIn("patients", cache_paths)

    # 10. Null role handling
    def test_null_role_handling(self):
        raw = {
            "timestamp": "2026-09-30T04:03:24.100Z",
            "eventId": "evt_null_role",
            "role": None,
            "operation": "READ",
            "sdkMethod": "getDoc",
            "firestorePath": "users/u_auth",
            "documentCount": 1,
            "caller": "auth.js:AuthService.resolveUserProfile",
            "currentScreen": "unknown",
        }
        event = AuditEvent.from_dict(raw, 0)
        self.assertIsNone(event.role)
        analysis = analyze_session_events([event], "test.json", "Null Role Test")
        self.assertIn("unauthenticated", analysis.by_role)
        self.assertEqual(analysis.by_role["unauthenticated"]["read_calls"], 1)

    # 11. Missing optional fields
    def test_missing_optional_fields(self):
        sparse = {
            "operation": "READ",
            "firestorePath": "minimal_path",
        }
        event = AuditEvent.from_dict(sparse, 0)
        self.assertEqual(event.operation, "READ")
        self.assertEqual(event.firestore_path, "minimal_path")
        self.assertEqual(event.caller, "unknown")
        self.assertEqual(event.current_screen, "unknown")
        self.assertIsNone(event.document_count)
        self.assertIsNone(event.role)

        analysis = analyze_session_events([event], "sparse.json", "Sparse Test")
        self.assertEqual(analysis.read_calls_count, 1)
        self.assertEqual(analysis.total_documents_observed, 0)

    # 12. Zero-document reads
    def test_zero_document_reads(self):
        zero_doc_event = {
            "timestamp": "2026-09-30T04:03:24.100Z",
            "eventId": "evt_zero",
            "role": "admin",
            "operation": "READ",
            "sdkMethod": "getDocs",
            "firestorePath": "empty_collection",
            "documentCount": 0,
            "caller": "db.js:test",
            "currentScreen": "dashboard",
        }
        event = AuditEvent.from_dict(zero_doc_event, 0)
        self.assertEqual(event.document_count, 0)
        analysis = analyze_session_events([event], "zero.json", "Zero Test")
        self.assertEqual(analysis.read_calls_count, 1)
        self.assertEqual(analysis.total_documents_observed, 0)
        self.assertEqual(analysis.by_path["empty_collection"]["read_calls"], 1)
        self.assertEqual(analysis.by_path["empty_collection"]["observed_documents"], 0)

    # 13. JSON report generation
    def test_json_report_generation(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            f1 = os.path.join(tmp_dir, "cold.json")
            f2 = os.path.join(tmp_dir, "warm.json")
            out_json = os.path.join(tmp_dir, "analysis.json")
            out_md = os.path.join(tmp_dir, "report.md")

            with open(f1, "w") as fp:
                json.dump(self.sample_cold_events, fp)
            with open(f2, "w") as fp:
                json.dump(self.sample_warm_events, fp)

            sessions, comparison, md_rep, json_data = run_analysis(
                file_configs=[(f1, "Cold Start"), (f2, "Warm Start")],
                output_json_path=out_json,
                output_report_path=out_md,
            )

            self.assertTrue(os.path.exists(out_json))
            with open(out_json, "r") as fp:
                loaded = json.load(fp)
            self.assertIn("metadata", loaded)
            self.assertIn("sessions", loaded)
            self.assertIn("comparison", loaded)
            self.assertEqual(len(loaded["sessions"]), 2)

    # 14. Markdown report generation
    def test_markdown_report_generation(self):
        c_events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_cold_events)]
        w_events = [AuditEvent.from_dict(e, idx) for idx, e in enumerate(self.sample_warm_events)]

        c_analysis = analyze_session_events(c_events, "cold.json", "Cold Start")
        w_analysis = analyze_session_events(w_events, "warm.json", "Warm Start")
        comparison = compare_cold_and_warm(c_analysis, w_analysis)

        md = generate_markdown_report([c_analysis, w_analysis], comparison)

        required_sections = [
            "1. Executive Summary",
            "2. Test Sessions",
            "3. Overall Metrics",
            "4. Cold vs Warm Comparison",
            "5. Top Read Sources",
            "6. Duplicate Candidates",
            "7. Cache Effectiveness Findings",
            "8. Listener Lifecycle Analysis",
            "9. Startup Burst Analysis",
            "10. Role Analysis",
            "11. Screen Analysis",
            "12. Caller Analysis",
            "13. Confirmed Facts",
            "14. Investigations Required",
            "15. What Cannot Be Determined From This Audit",
            "16. Recommended Next Investigation Steps",
        ]
        for sec in required_sections:
            self.assertIn(f"## {sec}", md, f"Missing required section: {sec}")

        self.assertIn("observed returned documents", md)
        self.assertIn("CACHE EFFECTIVENESS INVESTIGATION", md)


if __name__ == "__main__":
    unittest.main()
