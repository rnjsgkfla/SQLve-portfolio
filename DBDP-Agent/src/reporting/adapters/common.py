"""Evidence identities and source preservation shared by adapters."""
from copy import deepcopy

from reporting.models import Report

SOURCE_RESPONSE_ID = "source_response"
CLAIM_PREFIX = "claim/"


def base(request):
    return {
        "report_id": request.report_id, "report_version": request.report_version,
        "created_at": request.created_at, "entry": request.entry.model_dump(mode="json"),
        "trace": {"agents": []}, "correlation": {"client_ref": request.payload.get("client_ref")},
        "evidence": [], "unverified": [], "dependency_errors": [],
    }


def add_evidence(data, prefix, local_id, kind, raw, *, at=None, time_basis="unknown", source_ref=None,
                 validated=None, environment="unknown"):
    ref = f"{prefix}:{local_id}"
    if any(e["id"] == ref for e in data["evidence"]):
        raise ValueError("duplicate source evidence id")
    data["evidence"].append({"id": ref, "kind": kind, "source_ref": source_ref,
        "observed_at": at, "time_basis": time_basis, "validated_for_request": validated,
        "environment": environment, "data": deepcopy(raw)})
    return ref


def claim_id(evidence_id, reserved=lambda _: False):
    """The model names its evidence freely; move a name that collides with an adapter's own evidence
    (source_response, or reserved(name) for that adapter) under claim/. Other names are kept as is (#59)."""
    taken = evidence_id == SOURCE_RESPONSE_ID or evidence_id.startswith(CLAIM_PREFIX) or reserved(evidence_id)
    return f"{CLAIM_PREFIX}{evidence_id}" if taken else evidence_id


def remap(value, mapping):
    """Copy claims and resolve only known evidence IDs; retain unresolved references."""
    if isinstance(value, list):
        return [remap(item, mapping) for item in value]
    if not isinstance(value, dict):
        return deepcopy(value)
    result = {}
    for key, item in value.items():
        if key == "unresolved_refs":
            result.setdefault(key, []).extend(deepcopy(item))
            continue
        if key in {"evidence", "evidence_ids", "evidence_refs"} and isinstance(item, list):
            result["evidence_refs"] = [mapping[ref] for ref in item if isinstance(ref, str) and ref in mapping]
            unknown = [ref for ref in item if not isinstance(ref, str) or ref not in mapping]
            if unknown:
                result.setdefault("unresolved_refs", []).extend(unknown)
        else:
            result[key] = remap(item, mapping)
    return result


def trace(data, name, payload):
    usage = payload.get("usage")
    data["trace"]["agents"].append({"name": name,
        "model": (usage or {}).get("model"), "usage": deepcopy(usage),
        "prompt_version": payload.get("prompt_version")})


def check_source(request, target_id=None):
    payload = request.payload
    if payload.get("status") in {"queued", "running", "cancelled"}:
        raise ValueError("a report requires a terminal result with a diagnosis")
    if payload.get("id") and payload["id"] != request.source_id:
        raise ValueError("source_id differs from payload id")
    for supplied_target in (target_id, payload.get("target_id")):
        if supplied_target is not None and supplied_target != request.entry.target_id:
            raise ValueError("source target differs from report target")


def finish(data, payload, prefix):
    # Auditable exact source, including unknown extensions; its embedded refs are local.
    add_evidence(data, prefix, SOURCE_RESPONSE_ID, "source_response", payload)
    return Report.model_validate(data)
