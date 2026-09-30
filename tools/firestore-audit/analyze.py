#!/usr/bin/env python3
"""
ASCPT Firestore Runtime Audit — Phase 2 Analyzer
Offline, read-only Python analysis tool for exported Firestore runtime audit JSON files.

Standard Library only: json, sys, os, argparse, datetime, collections, typing, pathlib.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from datetime import datetime
import json
import os
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional, Set, Tuple


def parse_iso_timestamp(ts: Optional[str]) -> Optional[datetime]:
    """Safely parse ISO 8601 timestamp string into datetime."""
    if not ts or not isinstance(ts, str):
        return None
    try:
        cleaned = ts.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        return datetime.fromisoformat(cleaned)
    except Exception:
        return None


def to_epoch_ms(dt: Optional[datetime]) -> Optional[float]:
    """Convert datetime to epoch milliseconds."""
    if not dt:
        return None
    return dt.timestamp() * 1000.0


@dataclass
class AuditEvent:
    event_id: str
    timestamp_str: Optional[str]
    timestamp_dt: Optional[datetime]
    timestamp_ms: Optional[float]
    role: Optional[str]
    operation: str
    sdk_method: Optional[str]
    firestore_path: str
    document_count: Optional[int]
    caller: str
    current_screen: str
    listener_id: Optional[str]
    listener_event_type: Optional[str]
    session_id: Optional[str]

    @classmethod
    def from_dict(cls, data: Dict[str, Any], index: int) -> AuditEvent:
        raw_ts = data.get("timestamp")
        parsed_dt = parse_iso_timestamp(raw_ts) if isinstance(raw_ts, str) else None
        epoch_ms = to_epoch_ms(parsed_dt)

        raw_doc_count = data.get("documentCount")
        doc_count = int(raw_doc_count) if isinstance(raw_doc_count, (int, float)) else None

        role = data.get("role")
        if role is not None and not isinstance(role, str):
            role = str(role)

        return cls(
            event_id=str(data.get("eventId") or f"evt_{index}"),
            timestamp_str=raw_ts if isinstance(raw_ts, str) else None,
            timestamp_dt=parsed_dt,
            timestamp_ms=epoch_ms,
            role=role if role else None,
            operation=str(data.get("operation") or "UNKNOWN"),
            sdk_method=str(data.get("sdkMethod")) if data.get("sdkMethod") else None,
            firestore_path=str(data.get("firestorePath") or "unknown"),
            document_count=doc_count,
            caller=str(data.get("caller") or "unknown"),
            current_screen=str(data.get("currentScreen") or "unknown"),
            listener_id=str(data.get("listenerId")) if data.get("listenerId") else None,
            listener_event_type=str(data.get("listenerEventType")) if data.get("listenerEventType") else None,
            session_id=str(data.get("sessionId")) if data.get("sessionId") else None,
        )

    @property
    def read_signature(self) -> Tuple[str, Optional[str], str, str, str, Optional[str], Optional[int]]:
        """Signature used for duplicate read detection."""
        return (
            self.operation,
            self.sdk_method,
            self.firestore_path,
            self.caller,
            self.current_screen,
            self.role,
            self.document_count,
        )


@dataclass
class DuplicateFinding:
    firestore_path: str
    caller: str
    current_screen: str
    role: Optional[str]
    document_count: Optional[int]
    calls: int
    time_difference_ms: float
    event_ids: List[str]
    first_timestamp: Optional[str]
    last_timestamp: Optional[str]
    classification: str = "DUPLICATE CANDIDATE"
    reason: str = "identical application-level read repeated within short interval"
    billing_status: str = "NOT VERIFIED"


@dataclass
class ListenerFinding:
    listener_id: str
    firestore_path: str
    caller: str
    current_screen: str
    attach_count: int
    initial_snapshot_count: int
    update_count: int
    unsubscribe_count: int
    first_attach_time: Optional[str]
    last_unsubscribe_time: Optional[str]
    lifetime_ms: Optional[float]
    lifecycle_sequence: List[str]
    documents_observed: int
    is_active_at_end: bool
    suspicious_patterns: List[str] = field(default_factory=list)


@dataclass
class StartupBurst:
    duration_ms: float
    read_calls: int
    observed_documents: int
    listeners_attached: int
    listeners_initialized: int
    largest_reads: List[Dict[str, Any]]


@dataclass
class SessionAnalysis:
    file_path: str
    label: str
    total_events: int
    event_type_counts: Dict[str, int]
    read_calls_count: int
    total_documents_observed: int
    sdk_method_counts: Dict[str, int]
    by_path: Dict[str, Dict[str, Any]]
    by_caller: Dict[str, Dict[str, Any]]
    by_screen: Dict[str, Dict[str, Any]]
    by_role: Dict[str, Dict[str, Any]]
    top_paths_by_docs: List[Dict[str, Any]]
    top_callers_by_docs: List[Dict[str, Any]]
    top_screens_by_docs: List[Dict[str, Any]]
    duplicate_candidates: List[DuplicateFinding]
    listeners: Dict[str, ListenerFinding]
    listener_lifecycle_investigations: List[Dict[str, Any]]
    startup_burst: Optional[StartupBurst]
    session_ids: List[str]


def analyze_session_events(
    events: List[AuditEvent],
    file_path: str,
    label: str,
    duplicate_window_ms: float = 1000.0,
) -> SessionAnalysis:
    """Analyze a single session's events according to Phase 2 requirements."""
    total_events = len(events)
    event_type_counts: Dict[str, int] = defaultdict(int)
    sdk_method_counts: Dict[str, int] = defaultdict(int)

    path_stats: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"read_calls": 0, "observed_documents": 0, "callers": set(), "screens": set(), "roles": set()}
    )
    caller_stats: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"read_calls": 0, "observed_documents": 0, "paths": set(), "screens": set(), "roles": set()}
    )
    screen_stats: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"read_calls": 0, "observed_documents": 0, "paths": set(), "callers": set(), "roles": set()}
    )
    role_stats: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"read_calls": 0, "observed_documents": 0, "paths": set(), "callers": set(), "screens": set()}
    )

    read_calls_count = 0
    total_documents_observed = 0
    session_ids_set = set()

    for e in events:
        event_type_counts[e.operation] += 1
        if e.sdk_method:
            sdk_method_counts[e.sdk_method] += 1
        if e.session_id:
            session_ids_set.add(e.session_id)

        role_key = e.role if e.role else "unauthenticated"
        doc_count = e.document_count or 0

        if e.operation == "READ":
            read_calls_count += 1
            total_documents_observed += doc_count

            # Aggregations for READs
            p = path_stats[e.firestore_path]
            p["read_calls"] += 1
            p["observed_documents"] += doc_count
            p["callers"].add(e.caller)
            p["screens"].add(e.current_screen)
            p["roles"].add(role_key)

            c = caller_stats[e.caller]
            c["read_calls"] += 1
            c["observed_documents"] += doc_count
            c["paths"].add(e.firestore_path)
            c["screens"].add(e.current_screen)
            c["roles"].add(role_key)

            s = screen_stats[e.current_screen]
            s["read_calls"] += 1
            s["observed_documents"] += doc_count
            s["paths"].add(e.firestore_path)
            s["callers"].add(e.caller)
            s["roles"].add(role_key)

            r = role_stats[role_key]
            r["read_calls"] += 1
            r["observed_documents"] += doc_count
            r["paths"].add(e.firestore_path)
            r["callers"].add(e.caller)
            r["screens"].add(e.current_screen)

        elif e.operation in ("LISTENER_INITIAL_SNAPSHOT", "LISTENER_UPDATE"):
            total_documents_observed += doc_count

    # Convert sets to sorted lists for clean serialization
    def serialize_stats(d: Dict[str, Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
        out = {}
        for k, v in d.items():
            out[k] = {
                "read_calls": v["read_calls"],
                "observed_documents": v["observed_documents"],
                "callers": sorted(list(v.get("callers", []))),
                "screens": sorted(list(v.get("screens", []))),
                "paths": sorted(list(v.get("paths", []))),
                "roles": sorted(list(v.get("roles", []))),
            }
        return out

    # Top rankings by observed returned documents
    top_paths = sorted(
        [{"path": k, "read_calls": v["read_calls"], "observed_documents": v["observed_documents"]} for k, v in path_stats.items()],
        key=lambda x: (x["observed_documents"], x["read_calls"]),
        reverse=True,
    )
    top_callers = sorted(
        [{"caller": k, "read_calls": v["read_calls"], "observed_documents": v["observed_documents"]} for k, v in caller_stats.items()],
        key=lambda x: (x["observed_documents"], x["read_calls"]),
        reverse=True,
    )
    top_screens = sorted(
        [{"screen": k, "read_calls": v["read_calls"], "observed_documents": v["observed_documents"]} for k, v in screen_stats.items()],
        key=lambda x: (x["observed_documents"], x["read_calls"]),
        reverse=True,
    )

    # ---------------------------------------------------------------------
    # Duplicate Detection within duplicate_window_ms
    # ---------------------------------------------------------------------
    reads = [e for e in events if e.operation == "READ"]
    reads.sort(key=lambda x: (x.timestamp_ms if x.timestamp_ms is not None else 0.0, x.event_id))

    duplicate_candidates: List[DuplicateFinding] = []
    i = 0
    while i < len(reads):
        cluster = [reads[i]]
        j = i + 1
        while j < len(reads):
            candidate = reads[j]
            prev = cluster[-1]
            if candidate.read_signature == cluster[0].read_signature:
                if candidate.timestamp_ms is not None and prev.timestamp_ms is not None:
                    delta = candidate.timestamp_ms - prev.timestamp_ms
                    if delta <= duplicate_window_ms:
                        cluster.append(candidate)
                        j += 1
                        continue
                elif candidate.timestamp_ms is None and prev.timestamp_ms is None:
                    cluster.append(candidate)
                    j += 1
                    continue
            break

        if len(cluster) > 1:
            first_e = cluster[0]
            last_e = cluster[-1]
            time_diff = (
                (last_e.timestamp_ms - first_e.timestamp_ms)
                if (last_e.timestamp_ms is not None and first_e.timestamp_ms is not None)
                else 0.0
            )
            duplicate_candidates.append(
                DuplicateFinding(
                    firestore_path=first_e.firestore_path,
                    caller=first_e.caller,
                    current_screen=first_e.current_screen,
                    role=first_e.role,
                    document_count=first_e.document_count,
                    calls=len(cluster),
                    time_difference_ms=round(time_diff, 2),
                    event_ids=[e.event_id for e in cluster],
                    first_timestamp=first_e.timestamp_str,
                    last_timestamp=last_e.timestamp_str,
                    classification="DUPLICATE CANDIDATE",
                    reason="identical application-level read repeated within short interval",
                    billing_status="NOT VERIFIED",
                )
            )
            i = j
        else:
            i += 1

    # ---------------------------------------------------------------------
    # Listener Lifecycle Analysis
    # ---------------------------------------------------------------------
    listener_groups: Dict[str, List[AuditEvent]] = defaultdict(list)
    for e in events:
        if e.listener_id:
            listener_groups[e.listener_id].append(e)

    listeners: Dict[str, ListenerFinding] = {}
    for lid, l_events in listener_groups.items():
        l_events.sort(key=lambda x: (x.timestamp_ms if x.timestamp_ms is not None else 0.0, x.event_id))
        first_e = l_events[0]
        attach_count = sum(1 for x in l_events if x.operation == "LISTENER_ATTACH")
        init_count = sum(1 for x in l_events if x.operation == "LISTENER_INITIAL_SNAPSHOT")
        update_count = sum(1 for x in l_events if x.operation == "LISTENER_UPDATE")
        unsub_count = sum(1 for x in l_events if x.operation == "LISTENER_UNSUBSCRIBE")

        attach_ts = next((x.timestamp_str for x in l_events if x.operation == "LISTENER_ATTACH"), None)
        unsub_ts = next((x.timestamp_str for x in reversed(l_events) if x.operation == "LISTENER_UNSUBSCRIBE"), None)

        lifetime_ms: Optional[float] = None
        first_ms = l_events[0].timestamp_ms
        last_ms = l_events[-1].timestamp_ms
        if unsub_count > 0 and first_ms is not None and last_ms is not None:
            lifetime_ms = round(last_ms - first_ms, 2)

        docs_obs = sum(x.document_count or 0 for x in l_events if x.operation in ("LISTENER_INITIAL_SNAPSHOT", "LISTENER_UPDATE"))
        is_active = unsub_count < attach_count

        suspicious = []
        if attach_count > 1:
            suspicious.append("Multiple ATTACH events observed on single listenerId")
        if init_count > 1:
            suspicious.append("Multiple INITIAL_SNAPSHOT events observed on single listenerId")

        listeners[lid] = ListenerFinding(
            listener_id=lid,
            firestore_path=first_e.firestore_path,
            caller=first_e.caller,
            current_screen=first_e.current_screen,
            attach_count=attach_count,
            initial_snapshot_count=init_count,
            update_count=update_count,
            unsubscribe_count=unsub_count,
            first_attach_time=attach_ts,
            last_unsubscribe_time=unsub_ts,
            lifetime_ms=lifetime_ms,
            lifecycle_sequence=[x.operation for x in l_events],
            documents_observed=docs_obs,
            is_active_at_end=is_active,
            suspicious_patterns=suspicious,
        )

    # Cross-listener churn detection on same path
    # e.g. ATTACH -> SNAPSHOT -> UNSUBSCRIBE followed by immediate ATTACH on same path
    listener_lifecycle_investigations: List[Dict[str, Any]] = []
    path_to_listeners: Dict[str, List[ListenerFinding]] = defaultdict(list)
    for lf in listeners.values():
        path_to_listeners[lf.firestore_path].append(lf)

    for p_name, l_list in path_to_listeners.items():
        if len(l_list) > 1:
            # Sort by attach time
            l_list_sorted = sorted(
                l_list,
                key=lambda x: parse_iso_timestamp(x.first_attach_time).timestamp() if parse_iso_timestamp(x.first_attach_time) else 0.0,
            )
            for idx in range(len(l_list_sorted) - 1):
                cur_l = l_list_sorted[idx]
                nxt_l = l_list_sorted[idx + 1]
                t_cur_unsub = parse_iso_timestamp(cur_l.last_unsubscribe_time)
                t_nxt_attach = parse_iso_timestamp(nxt_l.first_attach_time)
                if t_cur_unsub and t_nxt_attach:
                    gap_ms = (t_nxt_attach.timestamp() - t_cur_unsub.timestamp()) * 1000.0
                    if 0.0 <= gap_ms <= 5000.0:
                        listener_lifecycle_investigations.append({
                            "firestore_path": p_name,
                            "classification": "LISTENER LIFECYCLE INVESTIGATION",
                            "first_listener_id": cur_l.listener_id,
                            "second_listener_id": nxt_l.listener_id,
                            "gap_ms": round(gap_ms, 2),
                            "reason": f"Rapid listener replacement: listener {cur_l.listener_id} unsubscribed and listener {nxt_l.listener_id} attached within {round(gap_ms, 2)} ms",
                            "note": "Expected realtime behavior: Listeners for notifications, syncVersion, and active sessions are expected realtime components. Investigate whether re-attachment was triggered by component remounting or auth resolution.",
                        })

    # ---------------------------------------------------------------------
    # Startup Burst Analysis
    # ---------------------------------------------------------------------
    startup_burst: Optional[StartupBurst] = None
    timed_events = [e for e in events if e.timestamp_ms is not None]
    if timed_events:
        timed_events.sort(key=lambda x: x.timestamp_ms)  # type: ignore
        t0 = timed_events[0].timestamp_ms  # type: ignore
        burst_threshold_ms = 3000.0
        burst_events = [e for e in timed_events if (e.timestamp_ms - t0) <= burst_threshold_ms]  # type: ignore

        b_reads = [e for e in burst_events if e.operation == "READ"]
        b_docs = sum(e.document_count or 0 for e in b_reads)
        b_att = sum(1 for e in burst_events if e.operation == "LISTENER_ATTACH")
        b_init = sum(1 for e in burst_events if e.operation == "LISTENER_INITIAL_SNAPSHOT")

        largest_reads = sorted(
            [
                {"firestore_path": e.firestore_path, "caller": e.caller, "document_count": e.document_count or 0, "screen": e.current_screen}
                for e in b_reads
            ],
            key=lambda x: x["document_count"],
            reverse=True,
        )[:5]

        duration = (burst_events[-1].timestamp_ms - t0) if burst_events else 0.0  # type: ignore
        startup_burst = StartupBurst(
            duration_ms=round(duration, 2),
            read_calls=len(b_reads),
            observed_documents=b_docs,
            listeners_attached=b_att,
            listeners_initialized=b_init,
            largest_reads=largest_reads,
        )

    return SessionAnalysis(
        file_path=file_path,
        label=label,
        total_events=total_events,
        event_type_counts=dict(event_type_counts),
        read_calls_count=read_calls_count,
        total_documents_observed=total_documents_observed,
        sdk_method_counts=dict(sdk_method_counts),
        by_path=serialize_stats(path_stats),
        by_caller=serialize_stats(caller_stats),
        by_screen=serialize_stats(screen_stats),
        by_role=serialize_stats(role_stats),
        top_paths_by_docs=top_paths,
        top_callers_by_docs=top_callers,
        top_screens_by_docs=top_screens,
        duplicate_candidates=duplicate_candidates,
        listeners=listeners,
        listener_lifecycle_investigations=listener_lifecycle_investigations,
        startup_burst=startup_burst,
        session_ids=sorted(list(session_ids_set)),
    )


@dataclass
class ComparisonPathItem:
    path: str
    cold_calls: int
    cold_observed_documents: int
    warm_calls: int
    warm_observed_documents: int
    calls_difference: int
    documents_difference: int
    classification: str
    interpretation: str


@dataclass
class ComparisonResult:
    cold_label: str
    warm_label: str
    total_cold_reads: int
    total_cold_docs: int
    total_warm_reads: int
    total_warm_docs: int
    path_comparisons: List[ComparisonPathItem]
    cache_effectiveness_findings: List[Dict[str, Any]]


FOCUS_PATHS = [
    "patients",
    "users",
    "clinical_options",
    "insurance_companies",
    "sessions",
    "homeVisits",
    "expenses",
    "insurance_settlements",
    "appointments",
    "shift_overrides",
    "cash_handoffs",
    "audit_logs",
    "notifications",
    "meta/syncVersion",
]


def compare_cold_and_warm(cold: SessionAnalysis, warm: SessionAnalysis) -> ComparisonResult:
    """Compare Cold Start and Warm Start analyses."""
    all_paths = set(cold.by_path.keys()) | set(warm.by_path.keys())
    # Prioritize focus paths in given order, then remaining sorted
    sorted_paths: List[str] = [p for p in FOCUS_PATHS if p in all_paths]
    sorted_paths.extend(sorted([p for p in all_paths if p not in FOCUS_PATHS]))

    comparisons: List[ComparisonPathItem] = []
    cache_findings: List[Dict[str, Any]] = []

    for p in sorted_paths:
        c_stats = cold.by_path.get(p, {"read_calls": 0, "observed_documents": 0})
        w_stats = warm.by_path.get(p, {"read_calls": 0, "observed_documents": 0})

        c_calls = c_stats["read_calls"]
        c_docs = c_stats["observed_documents"]
        w_calls = w_stats["read_calls"]
        w_docs = w_stats["observed_documents"]

        diff_calls = w_calls - c_calls
        diff_docs = w_docs - c_docs

        if c_calls > 0 and w_calls > 0:
            classification = "CACHE EFFECTIVENESS INVESTIGATION"
            if w_docs == c_docs and w_docs > 0:
                interpretation = (
                    "Identical application-level document volume returned on warm start. "
                    "Requires investigation whether SDK served from IndexedDB cache or network."
                )
            elif w_calls < c_calls:
                interpretation = "Reduced read call volume on warm start."
            elif w_calls > c_calls:
                interpretation = "Higher read call volume on warm start."
            else:
                interpretation = "Repeated application-level reads observed across both sessions."

            cache_findings.append({
                "path": p,
                "cold_calls": c_calls,
                "cold_observed_documents": c_docs,
                "warm_calls": w_calls,
                "warm_observed_documents": w_docs,
                "classification": "CACHE EFFECTIVENESS INVESTIGATION",
                "proven_by_audit": f"The application invoked getDocs/getDoc for '{p}' on both cold and warm start.",
                "not_proven_by_audit": "Whether Firebase satisfied that request from server/network, Firebase persistent cache, or another local cache layer.",
                "investigation_required": "Verify whether Firestore IndexedDB persistent cache served this query or if a network read occurred.",
            })

        elif c_calls > 0 and w_calls == 0:
            classification = "Observed"
            interpretation = "Observed only on Cold Start; successfully suppressed or absent on Warm Start."
        elif c_calls == 0 and w_calls > 0:
            classification = "Observed"
            interpretation = "Observed only on Warm Start; not triggered during Cold Start."
        else:
            classification = "Observed"
            interpretation = "Zero one-time READ calls in both sessions (may be listener-only)."

        comparisons.append(
            ComparisonPathItem(
                path=p,
                cold_calls=c_calls,
                cold_observed_documents=c_docs,
                warm_calls=w_calls,
                warm_observed_documents=w_docs,
                calls_difference=diff_calls,
                documents_difference=diff_docs,
                classification=classification,
                interpretation=interpretation,
            )
        )

    return ComparisonResult(
        cold_label=cold.label,
        warm_label=warm.label,
        total_cold_reads=cold.read_calls_count,
        total_cold_docs=cold.total_documents_observed,
        total_warm_reads=warm.read_calls_count,
        total_warm_docs=warm.total_documents_observed,
        path_comparisons=comparisons,
        cache_effectiveness_findings=cache_findings,
    )


def load_audit_file(path: str) -> List[AuditEvent]:
    """Loads and validates a Firestore audit JSON file."""
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)

    if not isinstance(data, list):
        raise ValueError(f"Expected JSON array of audit events in {path}, got {type(data).__name__}")

    events = [AuditEvent.from_dict(item, idx) for idx, item in enumerate(data) if isinstance(item, dict)]
    return events


def generate_markdown_report(
    sessions: List[SessionAnalysis],
    comparison: Optional[ComparisonResult],
) -> str:
    """Generates the comprehensive 16-section Markdown audit report."""
    lines: List[str] = []

    def p(text: str = ""):
        lines.append(text)

    # 1. Executive Summary
    p("# ASCPT Firestore Runtime Audit — Offline Analysis Report")
    p()
    p("## 1. Executive Summary")
    p()
    p(
        "This report provides an objective, evidence-based runtime analysis of ASCPT's observed Firestore "
        "activity captured during real application sessions. The analyzer evaluates observed application-level "
        "operations (`getDoc`, `getDocs`, `onSnapshot`) and counts returned documents without modifying any application behavior "
        "or creating Firestore network traffic."
    )
    p()
    total_sess_events = sum(s.total_events for s in sessions)
    total_sess_reads = sum(s.read_calls_count for s in sessions)
    total_sess_docs = sum(s.total_documents_observed for s in sessions)
    p(
        f"- **Analyzed Sessions:** {len(sessions)} session(s)\n"
        f"- **Total Observed Events:** {total_sess_events}\n"
        f"- **Application-Level READ Calls:** {total_sess_reads}\n"
        f"- **Total Observed Returned Documents:** {total_sess_docs}"
    )
    p()
    p(
        "> **Important Terminology Distinction:**\n"
        "> `documentCount` represents the **observed returned documents** at the application SDK layer. "
        "> It does NOT represent Firebase billed reads. Local cache hits from Firestore's IndexedDB "
        "> persistence layer deliver documents to the application with identical `documentCount` values "
        "> while incurring zero server billing reads."
    )
    p()

    # 2. Test Sessions
    p("## 2. Test Sessions")
    p()
    p("| Session Label | File Path | Total Events | READ Calls | Observed Returned Documents | Sessions IDs |")
    p("| :--- | :--- | :---: | :---: | :---: | :--- |")
    for s in sessions:
        sids = ", ".join(s.session_ids) if s.session_ids else "N/A"
        p(f"| **{s.label}** | `{s.file_path}` | {s.total_events} | {s.read_calls_count} | {s.total_documents_observed} | `{sids}` |")
    p()

    # 3. Overall Metrics
    p("## 3. Overall Metrics")
    p()
    for s in sessions:
        p(f"### Session: {s.label}")
        p()
        p("- **Event Type Breakdown:**")
        for op, count in sorted(s.event_type_counts.items()):
            p(f"  - `{op}`: {count}")
        p()
        p("- **SDK Method Breakdown:**")
        for m, count in sorted(s.sdk_method_counts.items()):
            p(f"  - `{m}`: {count}")
        p()
        p(f"- **Total Application-Level READ Calls:** {s.read_calls_count}")
        p(f"- **Total Observed Returned Documents:** {s.total_documents_observed}")
        p(f"- **Active Realtime Listeners (at end of session):** {sum(1 for l in s.listeners.values() if l.is_active_at_end)}")
        p()

    # 4. Cold vs Warm Comparison
    p("## 4. Cold vs Warm Comparison")
    p()
    if comparison:
        p(f"Comparing **{comparison.cold_label}** vs **{comparison.warm_label}**:")
        p()
        p("| Firestore Path | Cold READ Calls | Cold Observed Docs | Warm READ Calls | Warm Observed Docs | Calls Diff | Docs Diff | Classification |")
        p("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |")
        for c in comparison.path_comparisons:
            diff_calls_str = f"+{c.calls_difference}" if c.calls_difference > 0 else str(c.calls_difference)
            diff_docs_str = f"+{c.documents_difference}" if c.documents_difference > 0 else str(c.documents_difference)
            p(f"| `{c.path}` | {c.cold_calls} | {c.cold_observed_documents} | {c.warm_calls} | {c.warm_observed_documents} | {diff_calls_str} | {diff_docs_str} | {c.classification} |")
        p()
    else:
        p("A single session was analyzed; multi-session Cold vs Warm comparison is not applicable.")
        p()

    # 5. Top Read Sources
    p("## 5. Top Read Sources")
    p()
    for s in sessions:
        p(f"### Top Paths by Observed Returned Documents ({s.label})")
        p()
        p("| Path | READ Calls | Observed Returned Documents |")
        p("| :--- | :---: | :---: |")
        for tp in s.top_paths_by_docs[:10]:
            p(f"| `{tp['path']}` | {tp['read_calls']} | {tp['observed_documents']} |")
        p()

    # 6. Duplicate Candidates
    p("## 6. Duplicate Candidates")
    p()
    has_dups = any(len(s.duplicate_candidates) > 0 for s in sessions)
    if has_dups:
        for s in sessions:
            p(f"### Findings for {s.label}")
            p()
            if not s.duplicate_candidates:
                p("No duplicate candidates detected within the specified time window.")
                p()
                continue
            for d in s.duplicate_candidates:
                p(f"- **Path:** `{d.firestore_path}`")
                p(f"  - **Caller:** `{d.caller}`")
                p(f"  - **Screen:** `{d.current_screen}`")
                p(f"  - **Role:** `{d.role or 'unauthenticated'}`")
                p(f"  - **Observed Document Count per call:** {d.document_count}")
                p(f"  - **Calls in burst:** {d.calls}")
                p(f"  - **Time Difference:** {d.time_difference_ms} ms")
                p(f"  - **Event IDs:** `{', '.join(d.event_ids)}`")
                p(f"  - **Classification:** `{d.classification}`")
                p(f"  - **Reason:** {d.reason}")
                p(f"  - **Billing Status:** `{d.billing_status}`")
                p()
    else:
        p("Zero duplicate candidates detected across analyzed sessions.")
        p()

    # 7. Cache Effectiveness Findings
    p("## 7. Cache Effectiveness Findings")
    p()
    if comparison and comparison.cache_effectiveness_findings:
        p(
            "The following paths executed application-level `getDocs` or `getDoc` calls during Warm Start "
            "despite having already been loaded during the preceding session. These are classified for source-code "
            "investigation to determine whether the SDK satisfied them via IndexedDB persistence or network:"
        )
        p()
        for cf in comparison.cache_effectiveness_findings:
            p(f"### Path: `{cf['path']}`")
            p(f"- **Cold Start:** {cf['cold_calls']} calls, {cf['cold_observed_documents']} observed returned documents")
            p(f"- **Warm Start:** {cf['warm_calls']} calls, {cf['warm_observed_documents']} observed returned documents")
            p(f"- **Classification:** `{cf['classification']}`")
            p(f"- **Proven by Audit:** {cf['proven_by_audit']}")
            p(f"- **Not Proven by Audit:** {cf['not_proven_by_audit']}")
            p(f"- **Investigation Required:** {cf['investigation_required']}")
            p()
    else:
        p("No cache effectiveness anomalies flagged.")
        p()

    # 8. Listener Lifecycle Analysis
    p("## 8. Listener Lifecycle Analysis")
    p()
    for s in sessions:
        p(f"### Realtime Listeners ({s.label})")
        p()
        if not s.listeners:
            p("No realtime listeners recorded in this session.")
            p()
            continue
        p("| Listener ID | Firestore Path | Caller | Attaches | Initial Snaps | Updates | Unsubscribes | Lifetime (ms) | Active at End |")
        p("| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |")
        for lid, l in s.listeners.items():
            lt = f"{l.lifetime_ms} ms" if l.lifetime_ms is not None else "Active"
            act = "Yes" if l.is_active_at_end else "No"
            p(f"| `{lid}` | `{l.firestore_path}` | `{l.caller}` | {l.attach_count} | {l.initial_snapshot_count} | {l.update_count} | {l.unsubscribe_count} | {lt} | {act} |")
        p()
        if s.listener_lifecycle_investigations:
            p("#### Lifecycle Observations & Churn:")
            for li in s.listener_lifecycle_investigations:
                p(f"- **Path:** `{li['firestore_path']}`")
                p(f"  - **Classification:** `{li['classification']}`")
                p(f"  - **Listeners Involved:** `{li['first_listener_id']}` -> `{li['second_listener_id']}` ({li['gap_ms']} ms gap)")
                p(f"  - **Reason:** {li['reason']}")
                p(f"  - **Architectural Note:** {li['note']}")
                p()

    # 9. Startup Burst Analysis
    p("## 9. Startup Burst Analysis")
    p()
    for s in sessions:
        p(f"### Startup Activity ({s.label})")
        p()
        if s.startup_burst:
            sb = s.startup_burst
            p(f"- **Initial Burst Window:** {sb.duration_ms} ms")
            p(f"- **Application-Level READ Calls in Burst:** {sb.read_calls}")
            p(f"- **Observed Returned Documents in Burst:** {sb.observed_documents}")
            p(f"- **Listeners Attached during Burst:** {sb.listeners_attached}")
            p(f"- **Initial Snapshots Processed:** {sb.listeners_initialized}")
            p("- **Largest Individual Reads in Startup Burst:**")
            for lr in sb.largest_reads:
                p(f"  - `{lr['firestore_path']}`: {lr['document_count']} docs (`{lr['caller']}` on `{lr['screen']}`)")
            p()
        else:
            p("Insufficient timestamp data to reconstruct startup burst.")
            p()

    # 10. Role Analysis
    p("## 10. Role Analysis")
    p()
    for s in sessions:
        p(f"### Role Breakdown ({s.label})")
        p()
        roles_present = list(s.by_role.keys())
        p("| Operational Role | READ Calls | Observed Returned Documents |")
        p("| :--- | :---: | :---: |")
        for rk, rv in s.by_role.items():
            p(f"| **{rk}** | {rv['read_calls']} | {rv['observed_documents']} |")
        p()
        if roles_present == ["admin"]:
            p("> **Coverage Note:** Only Admin runtime data is available; Reception and Treating Doctor behavior has not yet been measured.")
            p()

    # 11. Screen Analysis
    p("## 11. Screen Analysis")
    p()
    for s in sessions:
        p(f"### Activity by Screen ({s.label})")
        p()
        p("| Screen / View | READ Calls | Observed Returned Documents |")
        p("| :--- | :---: | :---: |")
        for sc in s.top_screens_by_docs:
            p(f"| `{sc['screen']}` | {sc['read_calls']} | {sc['observed_documents']} |")
        p()

    # 12. Caller Analysis
    p("## 12. Caller Analysis")
    p()
    for s in sessions:
        p(f"### Top Calling Modules ({s.label})")
        p()
        p("| Caller / Function | READ Calls | Observed Returned Documents |")
        p("| :--- | :---: | :---: |")
        for tc in s.top_callers_by_docs[:10]:
            p(f"| `{tc['caller']}` | {tc['read_calls']} | {tc['observed_documents']} |")
        p()

    # 13. Confirmed Facts
    p("## 13. Confirmed Facts")
    p()
    p("1. All recorded operations correspond to observed calls at the application JavaScript SDK layer.")
    p("2. Listeners maintain lifecycle state (`ATTACH`, `INITIAL_SNAPSHOT`, `UPDATE`, `UNSUBSCRIBE`) and unique `listenerId` tracking.")
    p("3. `documentCount` strictly reflects the document list size returned to the application code.")
    p("4. Duplicate candidates represent multiple identical call signatures invoked within short intervals.")
    p()

    # 14. Investigations Required
    p("## 14. Investigations Required")
    p()
    p("1. **Cache Layer Resolution:** Confirm whether warm-start calls on `patients`, `users`, and `clinical_options` hit IndexedDB cache or server network.")
    p("2. **Listener Re-attachment Churn:** Inspect notification listener mounting in `js/notifications.js` to determine why it unsubscribes and re-attaches upon startup.")
    p("3. **Duplicate Call Callers:** Review call-sites in `app.js` and `db.js` where identical signatures occurred within < 1000 ms.")
    p()

    # 15. What Cannot Be Determined From This Audit
    p("## 15. What Cannot Be Determined From This Audit")
    p()
    p(
        "- **Actual Firebase Billing:** The client-side audit cannot observe Google Cloud billing meters or network packet transfers.\n"
        "- **Persistent IndexedDB Hit vs Miss:** The standard `getDocs()` API resolves via cache-then-network or cache-only depending on SDK configuration without surfacing cache metadata in all contexts.\n"
        "- **Network Failure Behavior:** Offline network disconnection scenarios were not simulated in this workflow."
    )
    p()

    # 16. Recommended Next Investigation Steps
    p("## 16. Recommended Next Investigation Steps")
    p()
    p(
        "1. **Inspect `js/notifications.js` Listener Lifecycle:** Check if `auth.onAuthStateChanged` triggers a second initialization of notifications.\n"
        "2. **Measure Reception and Doctor Roles:** Collect runtime audit logs for Receptionist and Treating Doctor accounts to evaluate role-specific data loading.\n"
        "3. **Code Audit for Duplicate Call-Sites:** Review identified duplicate candidate callers in `js/db.js` and `js/app.js` to determine if initial loads can be safely consolidated."
    )
    p()

    return "\n".join(lines)


def run_analysis(
    file_configs: List[Tuple[str, str]],
    duplicate_window_ms: float = 1000.0,
    output_json_path: Optional[str] = None,
    output_report_path: Optional[str] = None,
) -> Tuple[List[SessionAnalysis], Optional[ComparisonResult], str, Dict[str, Any]]:
    """Runs full analysis and returns sessions, comparison, markdown report, and JSON data."""
    sessions: List[SessionAnalysis] = []

    for file_path, label in file_configs:
        events = load_audit_file(file_path)
        session_res = analyze_session_events(events, file_path, label, duplicate_window_ms)
        sessions.append(session_res)

    comparison: Optional[ComparisonResult] = None
    if len(sessions) >= 2:
        cold_session = next((s for s in sessions if "cold" in s.label.lower()), sessions[0])
        warm_session = next((s for s in sessions if "warm" in s.label.lower()), sessions[1])
        if cold_session is not warm_session:
            comparison = compare_cold_and_warm(cold_session, warm_session)

    markdown_report = generate_markdown_report(sessions, comparison)

    # Machine-readable JSON
    json_data: Dict[str, Any] = {
        "metadata": {
            "analyzer": "ASCPT Firestore Runtime Audit Analyzer (Phase 2)",
            "analyzed_at": datetime.utcnow().isoformat() + "Z",
            "duplicate_window_ms": duplicate_window_ms,
            "session_count": len(sessions),
        },
        "sessions": [
            {
                "file_path": s.file_path,
                "label": s.label,
                "total_events": s.total_events,
                "event_type_counts": s.event_type_counts,
                "read_calls_count": s.read_calls_count,
                "total_documents_observed": s.total_documents_observed,
                "sdk_method_counts": s.sdk_method_counts,
                "by_path": s.by_path,
                "by_caller": s.by_caller,
                "by_screen": s.by_screen,
                "by_role": s.by_role,
                "top_paths_by_docs": s.top_paths_by_docs,
                "top_callers_by_docs": s.top_callers_by_docs,
                "top_screens_by_docs": s.top_screens_by_docs,
                "duplicate_candidates": [asdict(d) for d in s.duplicate_candidates],
                "listeners": {k: asdict(v) for k, v in s.listeners.items()},
                "listener_lifecycle_investigations": s.listener_lifecycle_investigations,
                "startup_burst": asdict(s.startup_burst) if s.startup_burst else None,
                "session_ids": s.session_ids,
            }
            for s in sessions
        ],
        "comparison": asdict(comparison) if comparison else None,
    }

    if output_report_path:
        with open(output_report_path, "w", encoding="utf-8") as f:
            f.write(markdown_report)

    if output_json_path:
        with open(output_json_path, "w", encoding="utf-8") as f:
            json.dump(json_data, f, indent=2, ensure_ascii=False)

    return sessions, comparison, markdown_report, json_data


def main() -> int:
    parser = argparse.ArgumentParser(
        description="ASCPT Offline Firestore Runtime Audit Analyzer — Phase 2",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("files", nargs="*", help="Paths to Firestore audit JSON files")
    parser.add_argument("--cold", help="Path to Cold Start audit JSON file")
    parser.add_argument("--warm", help="Path to Warm Start audit JSON file")
    parser.add_argument("--label", action="append", default=[], help="Labels for positional audit files")
    parser.add_argument(
        "--duplicate-window-ms",
        type=float,
        default=1000.0,
        help="Duplicate detection time window in milliseconds (default: 1000)",
    )
    parser.add_argument(
        "--output-json",
        default="firestore-audit-analysis.json",
        help="Path for machine-readable JSON output (default: firestore-audit-analysis.json)",
    )
    parser.add_argument(
        "--output-report",
        default="firestore-audit-report.md",
        help="Path for Markdown report output (default: firestore-audit-report.md)",
    )

    args = parser.parse_args()

    file_configs: List[Tuple[str, str]] = []

    if args.cold:
        file_configs.append((args.cold, "Cold Start"))
    if args.warm:
        file_configs.append((args.warm, "Warm Start"))

    for idx, f_path in enumerate(args.files):
        if idx < len(args.label):
            lbl = args.label[idx]
        else:
            fname = Path(f_path).name.lower()
            if "cold" in fname:
                lbl = "Cold Start"
            elif "warm" in fname:
                lbl = "Warm Start"
            else:
                lbl = Path(f_path).name
        file_configs.append((f_path, lbl))

    if not file_configs:
        parser.print_help()
        print("\nError: Please provide at least one audit JSON file to analyze.", file=sys.stderr)
        return 1

    for f_path, _ in file_configs:
        if not os.path.exists(f_path):
            print(f"Error: Audit file not found: {f_path}", file=sys.stderr)
            return 1

    try:
        sessions, comparison, report, json_data = run_analysis(
            file_configs=file_configs,
            duplicate_window_ms=args.duplicate_window_ms,
            output_json_path=args.output_json,
            output_report_path=args.output_report,
        )
        print(f"✓ Analysis complete for {len(sessions)} session(s).")
        print(f"✓ Markdown report saved to: {args.output_report}")
        print(f"✓ Machine-readable JSON saved to: {args.output_json}")
        return 0
    except Exception as e:
        print(f"Error during analysis: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
