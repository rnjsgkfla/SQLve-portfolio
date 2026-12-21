"""Structured diagnosis report v2 (docs/api-spec.md section 4): submit tool schema, validation,
consistency checks (4.6), routing (4.6) and the DBA-Bench conversion (4.5).

Ported unchanged from the agent measured on DBA-Bench PG18 (experiment `_out3_`, terra medium, dev 12/25,
judge-stable; see docs/evaluation.md). Changing a rule here changes measured behaviour: re-evaluate.
"""
import copy

PROBLEM_CLASSES = ("query", "contention_by_design", "configuration", "capacity_load",
                   "infrastructure", "external", "no_issue", "undetermined")
LOCATIONS = ("in_db", "db_host", "outside_db", "unknown")
CONFIDENCE_LEVELS = ("high", "medium", "low")
EVIDENCE_SOURCES = ("sql", "log", "metric", "alert")
ALTERNATIVE_STATUSES = ("ruled_out", "less_likely", "possible")
RISK_LEVELS = ("low", "medium", "high")
TUNING_ISSUES = ("stale_statistics", "missing_index", "implicit_cast", "plan_regression", "data_skew",
                 "sort_spill", "deep_offset", "inefficient_sql", "other")
COMPLETENESS = ("complete", "turn_limit", "db_unreachable")
EMPTY_OUTCOME = {"changes": [], "verification": []}


def _string(description):
    return {"type": "string", "description": description}


def _enum(values, description):
    return {"type": "string", "enum": list(values), "description": description}


_V1_SUBMIT_TOOL = {"type": "function", "function": {
    "name": "submit",
    "description": "Submit the final diagnosis report. This is a diagnosis only: nothing was changed or repaired.",
    "parameters": {"type": "object", "required": ["report"], "properties": {"report": {
        "type": "object",
        "required": ["headline", "problem_class", "location", "primary_cause", "causal_chain", "evidence",
                     "alternatives", "unverified", "tuning_target", "suggested_actions"],
        "properties": {
            "headline": _string("One plain sentence: what is wrong and why."),
            "problem_class": _enum(PROBLEM_CLASSES, "Class of the primary cause."),
            "location": _enum(LOCATIONS, "Where the primary cause is."),
            "primary_cause": {
                "type": "object", "required": ["statement", "entity", "confidence", "confidence_basis"],
                "properties": {
                    "statement": _string("The single most likely primary cause, stated plainly."),
                    "entity": _string("Affected table, session (pid, application_name), query or setting."),
                    "confidence": _enum(CONFIDENCE_LEVELS, "Graded by the kind of evidence (see instructions)."),
                    "confidence_basis": _string("Why this grade: what was observed directly and what is inferred."),
                },
            },
            "causal_chain": {"type": "array", "description": "From root cause (order 1) to the alerted symptom.",
                             "items": {"type": "object", "required": ["order", "step", "evidence"], "properties": {
                                 "order": {"type": "integer"},
                                 "step": _string("One link of the chain."),
                                 "entity": _string("Entity this step is about (optional)."),
                                 "evidence": {"type": "array", "items": _string("Evidence id from the evidence list.")},
                             }}},
            "evidence": {"type": "array", "items": {"type": "object", "required": ["id", "source", "ref", "claim"],
                                                    "properties": {
                "id": _string("Short id used by causal_chain, e.g. e1."),
                "source": _enum(EVIDENCE_SOURCES, "Kind of tool result."),
                "ref": _string("Evidence id of the tool result (from 'Evidence <id>:'), or 'alert'."),
                "claim": _string("What that result showed, with values exactly as returned."),
            }}},
            "alternatives": {"type": "array", "items": {"type": "object", "required": ["hypothesis", "status", "reason"],
                                                        "properties": {
                "hypothesis": _string("A competing explanation."),
                "status": _enum(ALTERNATIVE_STATUSES, "What the evidence says about it."),
                "reason": _string("Why."),
            }}},
            "unverified": {"type": "array", "items": _string("Something relevant you could not check.")},
            "tuning_target": {"type": "object", "required": ["needed", "queryids", "reason"], "properties": {
                "needed": {"type": "boolean", "description": "True when a query needs tuning."},
                "queryids": {"type": "array", "items": _string("Observed pg_stat_statements queryid.")},
                "reason": _string("Why tuning is or is not the remedy."),
            }},
            "suggested_actions": {"type": "array", "items": {"type": "object", "required": ["action", "risk"],
                                                             "properties": {
                "action": _string("A proposed action (not performed)."),
                "risk": _enum(RISK_LEVELS, "Operational risk of the action."),
            }}},
        },
    }}},
}}


def _v2_submit_tool():
    tool = copy.deepcopy(_V1_SUBMIT_TOOL)
    report = tool["function"]["parameters"]["properties"]["report"]["properties"]
    report["problem_class"]["description"] = (
        "Class of the primary cause, by where it is observed. App-created states visible in PostgreSQL (idle "
        "transactions, leaked connections, retry storms) are not external.")
    report["tuning_target"] = {
        "type": "object", "required": ["needed", "queryids", "issue", "query_text", "tables", "evidence", "reason"],
        "properties": {
            "needed": {"type": "boolean", "description": "True only when changing a query is the remedy."},
            "queryids": {"type": "array", "items": _string("Observed pg_stat_statements queryid; empty when not needed.")},
            "issue": _enum((*TUNING_ISSUES, "none"), "Why the query is inefficient; none when not needed."),
            "query_text": _string("Observed (normalized) query text; empty string when not needed or not observed."),
            "tables": {"type": "array", "items": _string("Table involved.")},
            "evidence": {"type": "array", "items": _string("Evidence id showing the inefficiency.")},
            "reason": _string("Why tuning is or is not the remedy."),
        },
    }
    return tool


SUBMIT_TOOL = _v2_submit_tool()


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _strings(value):
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def normalize_structured(report):
    """Validate a structured report. Returns (clean_report, None) or (None, reason shown to the model)."""
    if not isinstance(report, dict):
        return None, "report must be an object"
    if not _text(report.get("headline")):
        return None, "headline must be a non-empty sentence"
    for key, allowed in (("problem_class", PROBLEM_CLASSES), ("location", LOCATIONS)):
        if report.get(key) not in allowed:
            return None, f"{key} must be one of {', '.join(allowed)}"
    cause = report.get("primary_cause")
    if not isinstance(cause, dict) or not all(_text(cause.get(k)) for k in ("statement", "entity")):
        return None, "primary_cause needs a non-empty statement and entity"
    if cause.get("confidence") not in CONFIDENCE_LEVELS:
        return None, f"primary_cause.confidence must be one of {', '.join(CONFIDENCE_LEVELS)}"
    evidence = report.get("evidence")
    if not isinstance(evidence, list) or not all(
            isinstance(e, dict) and _text(e.get("id")) and _text(e.get("claim")) and e.get("source") in EVIDENCE_SOURCES
            for e in evidence):
        return None, f"each evidence item needs id, claim and a source in {', '.join(EVIDENCE_SOURCES)}"
    chain = report.get("causal_chain")
    if not isinstance(chain, list) or not chain or not all(
            isinstance(s, dict) and _text(s.get("step")) and _strings(s.get("evidence", [])) for s in chain):
        return None, "causal_chain needs at least one step, each with a step text and a list of evidence ids"
    alternatives = report.get("alternatives", [])
    if not isinstance(alternatives, list) or not all(
            isinstance(a, dict) and _text(a.get("hypothesis")) and a.get("status") in ALTERNATIVE_STATUSES
            for a in alternatives):
        return None, f"each alternative needs a hypothesis and a status in {', '.join(ALTERNATIVE_STATUSES)}"
    tuning = report.get("tuning_target")
    if not isinstance(tuning, dict) or not isinstance(tuning.get("needed"), bool):
        return None, "tuning_target.needed must be true or false"
    queryids = tuning.get("queryids")
    if queryids is None:
        queryids = []
    if not _strings(queryids):
        # A bare number or string would be iterated digit by digit into wrong queryids.
        return None, "tuning_target.queryids must be a list of queryid strings"
    actions = report.get("suggested_actions", [])
    if not isinstance(actions, list) or not all(isinstance(a, dict) and _text(a.get("action")) for a in actions):
        return None, "each suggested action needs an action text"
    unverified = report.get("unverified", [])
    if not _strings(unverified):
        return None, "unverified must be a list of strings"

    def order(step):
        value = step.get("order")
        return value if isinstance(value, int) else 1_000_000

    return {
        "headline": report["headline"].strip(),
        "problem_class": report["problem_class"],
        "location": report["location"],
        "primary_cause": {"statement": cause["statement"].strip(), "entity": cause["entity"].strip(),
                          "confidence": cause["confidence"],
                          "confidence_basis": cause.get("confidence_basis") if _text(cause.get("confidence_basis")) else ""},
        "causal_chain": [{"order": i, "step": s["step"].strip(),
                          "entity": s["entity"].strip() if _text(s.get("entity")) else "",
                          "evidence": list(s.get("evidence", []))}
                         for i, s in enumerate(sorted(chain, key=order), start=1)],
        "evidence": [{"id": e["id"], "source": e["source"], "ref": str(e.get("ref") or ""), "claim": e["claim"].strip()}
                     for e in evidence],
        "alternatives": [{"hypothesis": a["hypothesis"].strip(), "status": a["status"],
                          "reason": a.get("reason") if _text(a.get("reason")) else ""} for a in alternatives],
        "unverified": [u.strip() for u in unverified if u.strip()],
        "tuning_target": {"needed": tuning["needed"],
                          "queryids": [q for q in queryids if q.strip()],
                          "reason": tuning.get("reason") if _text(tuning.get("reason")) else ""},
        "suggested_actions": [{"action": a["action"].strip(),
                               "risk": a.get("risk") if a.get("risk") in RISK_LEVELS else "medium",
                               "performed": False} for a in actions],
    }, None


def check_tuning(clean, raw_tuning):
    """Consistency rules (spec 4.6). Returns (tuning_target, None) or (None, reason shown to the model)."""
    needed = clean["tuning_target"]["needed"]
    queryids = clean["tuning_target"]["queryids"]
    cls = clean["problem_class"]
    issue = raw_tuning.get("issue")
    issue = None if issue in (None, "none") else issue
    ids = {e["id"] for e in clean["evidence"]}
    evidence = raw_tuning.get("evidence") or []
    if not _strings(evidence) or not _strings(raw_tuning.get("tables") or []):
        return None, "tuning_target.evidence and tuning_target.tables must be lists of strings"
    if cls == "query" and not needed:
        return None, "problem_class query requires tuning_target.needed true"
    if cls in ("no_issue", "external") and needed:
        return None, f"problem_class {cls} requires tuning_target.needed false"
    if needed and issue not in TUNING_ISSUES:
        return None, f"when tuning is needed, tuning_target.issue must be one of {', '.join(TUNING_ISSUES)}"
    if needed and not any(e in ids for e in evidence):
        return None, "when tuning is needed, tuning_target.evidence must cite at least one id from the evidence list"
    if not needed and queryids:
        return None, "when tuning is not needed, tuning_target.queryids must be empty"
    query_text = raw_tuning.get("query_text")
    return {**clean["tuning_target"],
            "issue": issue if needed else None,
            "query_text": query_text.strip() if needed and _text(query_text) else "",
            "tables": [t.strip() for t in raw_tuning.get("tables") or [] if t.strip()],
            "evidence": [e for e in evidence if e in ids]}, None


ALERT_REF = "alert"


def check_references(clean, issued_ids=None):
    """Every citation must resolve (not in the measured agent; stored v2 submissions all pass, 75/75).

    evidence ids are unique; causal_chain cites evidence ids or "alert"; a ref is "alert" exactly when the
    source is alert, otherwise an evidence id this session issued for a tool result (skipped when
    issued_ids is None, e.g. for stored submissions). Returns None or the reason shown to the model.
    """
    ids = set()
    for item in clean["evidence"]:
        if item["id"] in ids:
            return f"evidence id {item['id']} is used more than once; give each evidence item its own id"
        ids.add(item["id"])
    for step in clean["causal_chain"]:
        for cited in step["evidence"]:
            if cited not in ids and cited != ALERT_REF:
                return (f"causal_chain step {step['order']} cites {cited[:80]}, which is not an id in the evidence "
                        f"list; cite evidence ids, or '{ALERT_REF}' for the alert itself")
    for item in clean["evidence"]:
        ref = item["ref"]
        if (item["source"] == "alert") != (ref == ALERT_REF):
            return f"evidence {item['id']}: use ref '{ALERT_REF}' exactly when the source is alert"
        if ref != ALERT_REF and issued_ids is not None and ref not in issued_ids:
            return (f"evidence {item['id']} has ref {ref[:80]}, which is not the id of a tool result in this "
                    "diagnosis; copy the id after 'Evidence' in the tool result it comes from")
    return None


def validate_submission(raw, issued_ids=None):
    """Full v2 check of a submitted report. Returns (clean_report, None) or (None, reason).

    issued_ids: evidence ids of the tool results the model has seen; None skips the ref lookup only.
    """
    clean, problem = normalize_structured(raw)
    if problem:
        return None, problem
    problem = check_references(clean, issued_ids)
    if problem:
        return None, problem
    tuning, problem = check_tuning(clean, raw.get("tuning_target") or {})
    if problem:
        return None, problem
    clean["tuning_target"] = tuning
    return clean, None


def fallback_report(reason):
    """Report used when the model never produced a valid one; routes to human review (undetermined)."""
    return {
        "headline": "The agent could not produce a valid diagnosis report.",
        "problem_class": "undetermined", "location": "unknown",
        "primary_cause": {"statement": "Not determined.", "entity": "unknown", "confidence": "low",
                          "confidence_basis": reason},
        "causal_chain": [{"order": 1, "step": "No valid report was submitted.", "entity": "", "evidence": []}],
        "evidence": [], "alternatives": [], "unverified": [reason],
        "tuning_target": {"needed": False, "queryids": [], "reason": "No diagnosis.", "issue": None,
                          "query_text": "", "tables": [], "evidence": []},
        "suggested_actions": [],
    }


# ---- routing (spec 4.6), fixed rules, no LLM ------------------------------------------------
ROUTES = ("tuning_agent", "human_review", "closed", "ops_report")


def route(report):
    """Next step for a finished report: tuning_agent | human_review | closed | ops_report."""
    tuning = report["tuning_target"]
    if tuning["needed"]:
        return "tuning_agent" if tuning["queryids"] else "human_review"
    if report["problem_class"] == "no_issue":
        return "closed"
    if report["problem_class"] == "undetermined":
        return "human_review"
    return "ops_report"


# ---- DBA-Bench conversion (spec 4.5), used by the evaluation adapter ---------------------
def to_benchmark(report):
    """Structured report -> DBA-Bench submit report.

    primary_cause -> conditions[0] (root_cause) with the root step's evidence; later chain steps -> findings;
    headline, class, confidence, ruled-out/other alternatives and unverified items -> summary.
    """
    claims = {e["id"]: e["claim"] for e in report["evidence"]}

    def cite(ids):
        return [claims[i] for i in ids if i in claims]

    cause, chain = report["primary_cause"], report["causal_chain"]
    root_evidence = cite(chain[0]["evidence"]) or [e["claim"] for e in report["evidence"][:3]]
    conditions = [{"type": "root_cause", "factor": cause["statement"], "entity": cause["entity"],
                   "evidence": root_evidence}]
    for step in chain[1:]:
        conditions.append({"type": "finding", "factor": step["step"], "entity": step["entity"] or cause["entity"],
                           "evidence": cite(step["evidence"])})
    parts = [report["headline"],
             f"Problem class: {report['problem_class']}; location: {report['location']}.",
             f"Confidence in the primary cause: {cause['confidence']}"
             + (f" ({cause['confidence_basis']})." if cause["confidence_basis"] else ".")]
    ruled_out = [a for a in report["alternatives"] if a["status"] == "ruled_out"]
    others = [a for a in report["alternatives"] if a["status"] != "ruled_out"]
    if ruled_out:
        parts.append("Ruled out: " + "; ".join(
            a["hypothesis"] + (f" ({a['reason']})" if a["reason"] else "") for a in ruled_out) + ".")
    if others:
        parts.append("Other possible causes: " + "; ".join(f"{a['hypothesis']} ({a['status']})" for a in others) + ".")
    if report["unverified"]:
        parts.append("Not verified: " + "; ".join(report["unverified"]) + ".")
    return {"diagnosis": {"conditions": conditions}, "outcome": dict(EMPTY_OUTCOME), "summary": " ".join(parts)}
