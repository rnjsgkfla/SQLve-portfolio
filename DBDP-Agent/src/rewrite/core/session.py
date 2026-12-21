"""Bounded investigation -> retrieval -> applicability -> generation -> verification loop.

Like monitoring_agent.core.session, external clients are injected and the final report is
checked before return. Unlike diagnosis, tools have a fixed order: the model cannot
skip applicability gates, execute SQL, or declare its own proposal verified.
"""
import json
import os
import re
from collections import deque
from datetime import datetime, timezone
from time import monotonic

from monitoring_agent.tools.http_budget import http_budget
from rewrite.core import policy
from rewrite.core.diagnostics import CandidateDiagnostics
from rewrite.core.models import VerifiedCandidate
from rewrite.core.report import build_result
from rewrite.tools.clients import DependencyError
from rewrite.tools.mcp_verifier import COMPARISON_TIMEOUT_SECONDS
from rewrite.tools.sql import (fingerprint, keywords, request_hash, validate_candidate_scope,
                               validate_parameters, validate_select)

MAX_CANDIDATES = 3
MAX_GENERATION_ATTEMPTS = 5


class Session:
    def __init__(self, settings, knowledge, tools, model):
        self.settings, self.knowledge, self.tools, self.model = settings, knowledge, tools, model

    def run(self, request):
        from rewrite.core.report_handoff import attach_report_handoff
        deadline = monotonic() + self.settings.request_budget_seconds
        if not os.getenv("REWRITE_BGE_REPORT_DIR"):
            return attach_report_handoff(self._run(request, deadline), request)
        from case_store import candidate_shadow
        state = {}
        token = candidate_shadow.pending.set(state)
        started = monotonic()
        try:
            result = attach_report_handoff(self._run(request, deadline), request)
            candidate_shadow.enqueue(state, result, started, self.settings)
            return result
        finally:
            candidate_shadow.pending.reset(token)

    def _run(self, request, deadline):
        from rewrite.input.handoff import MonitoringHandoff
        if isinstance(request, MonitoringHandoff):
            from rewrite.core.handoff import run_handoff
            return run_handoff(self, request, deadline=deadline)
        from rewrite.core.models import UpstreamReport, RewriteRequest
        if isinstance(request, UpstreamReport):
            request = RewriteRequest(reports=[request], client_ref=request.report_id)
        current = request.reports[0]
        validate_select(current.sql)
        validate_parameters(current.sql, current.parameters)
        from rewrite.input.query_check import preflight
        routed = preflight(request)
        if routed:
            code, reason = routed
            return build_result(request, code,
                context_checks=[policy.check("query_check_handoff", False, reason)])
        for upstream in request.reports:
            if (upstream.source == "query_check" and upstream.report.get("conclusion") is not None
                    and not policy.fresh(upstream.observed_at, datetime.now(timezone.utc),
                                         self.settings.max_handoff_age_seconds)):
                return build_result(request, "INSUFFICIENT_EVIDENCE", context_checks=[policy.check(
                    "fresh_query_check_handoff", False, "Query Check 수집 시작 시각이 인계 유효 범위를 벗어났습니다.")])
        identity = request_hash(current.target_id, current.sql, current.parameters)
        inspection = schema = search = None
        errors = []
        base = {"target_id": current.target_id, "sql": current.sql,
                "parameters": current.parameters, "request_hash": identity}
        from rewrite.input.query_check import has_reusable_plan, reuse_context
        reuse = has_reusable_plan(request)
        if reuse:
            inspection, schema, errors = reuse_context(request, self.knowledge, self.settings.max_handoff_age_seconds)
        try:
            if not reuse:
                inspection = self.tools.inspect({**base, "execute": False})
        except DependencyError as exc:
            errors.append({"dependency": exc.dependency, "message": str(exc)})
        try:
            if not reuse:
                schema = self.knowledge.schemas({"target_id": current.target_id,
                "keywords": keywords(current.sql),
                "relations": [r.model_dump() for r in inspection.relations] if inspection else [],
                "schema_revision": inspection.schema_revision if inspection else None})
        except DependencyError as exc:
            errors.append({"dependency": exc.dependency, "message": str(exc)})
        try:
            # The OpenAI adapter builds an allowlisted, literal-free payload.
            query = json.dumps({"sql": current.sql, "parameters": current.parameters,
                                "bottlenecks": inspection.bottlenecks if inspection else [],
                                "reports": [r.report for r in request.reports]}, ensure_ascii=False)
            vector = self.model.embed(query)
            search = self.knowledge.search({"target_id": current.target_id, "vector": vector,
                "embedding_model": self.settings.embedding_model, "dimensions": len(vector),
                "top_k": self.settings.top_k, "approval_status": "approved"})
            if (search.embedding_model != self.settings.embedding_model
                    or search.dimensions != self.settings.embedding_dimensions
                    or len({m.case.case_id for m in search.matches}) != len(search.matches)):
                raise DependencyError("case_store", "case_store: incompatible embedding index or duplicate cases")
        except DependencyError as exc:
            search = None
            errors.append({"dependency": exc.dependency, "message": str(exc)})
        return self.decide(request, inspection, schema, search, errors, deadline=deadline)

    def assess_case(self, match, request, inspection, schema, errors, compatibility, search=None):
        assessment = policy.assess(match, request, inspection, schema, search=search)
        revision = next(check for check in assessment.checks if check.name == "schema_revision")
        other_target = match.case.target_id != request.reports[0].target_id
        if (other_target and revision.status == "fail" and policy.portable(match.case)
                and not any(check.status == "fail" and check.name != "schema_revision" for check in assessment.checks)):
            # Same DB, other connection: its revision numbers are not ours, so the declared structure decides.
            # The same target never takes this path: a revision change there goes through the compatibility API,
            # which also covers what column_type cannot express (CHECK constraints, undeclared indexes).
            # No upstream/revision guard is needed here, unlike that path: the requirements are read from the
            # current tables themselves, not from a diff of stored revisions, and decide() has already required
            # schema_identity, fresh_schema and schema_coverage to hold for this schema.
            index = assessment.checks.index(revision)
            self._unknown_requirements_fail(assessment)
            requirements = [check for check in assessment.checks if check.name.startswith("schema_requirement_")]
            satisfied = all(check.status == "pass" for check in requirements)
            assessment.checks[index] = policy.check(
                "schema_requirements", satisfied,
                "사례가 선언한 컬럼 타입·NOT NULL·유일키 조건을 현재 스키마가 모두 만족" if satisfied
                else "사례가 선언한 구조 조건 중 현재 스키마가 만족하지 않거나 확인할 수 없는 항목이 있음",
                [match.case.case_id, f"{match.case.target_id}@{match.case.schema_revision}"])
            return assessment
        if other_target:
            if revision.status == "fail" and policy.same_db(match.case, request.reports[0].target_id, search):
                revision.reason = ("같은 DB의 다른 연결에서 승인돼 스키마 리비전 번호를 비교할 수 없고, "
                                   "구조 조건(column_type)이 없음")
            return assessment
        current_revision = schema.schema_revision
        baseline_revision = match.case.schema_revision
        if (current_revision is None or current_revision != inspection.schema_revision
                or current_revision == baseline_revision or schema.origin != "upstream"
                or not all(re.fullmatch(r"v[1-9][0-9]*", value) for value in (current_revision, baseline_revision))
                or any(check.status == "fail" and check.name != "schema_revision" for check in assessment.checks)):
            return assessment

        relations = tuple(sorted(relation.key() for relation in match.case.relations))
        cache_key = (schema.target_id, current_revision, baseline_revision, relations)
        if cache_key not in compatibility:
            try:
                compatibility[cache_key] = self.knowledge.schema_compatibility({
                    "target_id": schema.target_id, "schema_revision": current_revision,
                    "baseline_schema_revision": baseline_revision,
                    "relations": [{"schema_name": name, "table": table} for name, table in relations],
                })
            except DependencyError as exc:
                compatibility[cache_key] = None
                errors.append({"dependency": exc.dependency, "message": str(exc)})
        compatible = compatibility[cache_key]
        for index, check in enumerate(assessment.checks):
            if check.name == "schema_revision":
                assessment.checks[index] = policy.check(
                    "schema_compatibility", compatible,
                    "스키마 저장소 응답을 확인하지 못해 호환성 미확인" if compatible is None
                    else "승인 시점과 최신 수집본에서 사례가 참조하는 테이블의 구조 일치",
                    [match.case.case_id])
                break
        self._unknown_requirements_fail(assessment)
        return assessment

    @staticmethod
    def _unknown_requirements_fail(assessment):
        # Do not generate a cross-revision candidate with an unobserved explicit schema dependency.
        for check in assessment.checks:
            if check.name.startswith("schema_requirement_") and check.status == "unknown":
                check.status = "fail"

    def _verification_budget_seconds(self, use_comparison):
        http_timeout = self.settings.timeout_seconds
        if not use_comparison:
            return http_timeout
        if getattr(self.tools, "session_bound", False):
            return self.tools.comparison_budget_seconds()
        # Standalone comparison opens and closes a separate tool session for every candidate.
        return http_timeout + 5 * COMPARISON_TIMEOUT_SECONDS + 2

    def decide(self, request, inspection, schema, search, errors, compatibility=None, *, deadline=None):
        if os.getenv("REWRITE_BGE_REPORT_DIR"):
            from case_store.candidate_shadow import capture
            capture(request, inspection, schema, search)
        if deadline is None:
            deadline = monotonic() + self.settings.request_budget_seconds
        current = request.reports[0]
        identity = request_hash(current.target_id, current.sql, current.parameters)
        base = {"target_id": current.target_id, "sql": current.sql,
                "parameters": current.parameters, "request_hash": identity}
        context = policy.context_checks(request, inspection, schema, self.settings) if inspection and schema else [
            policy.check("inspection_available", inspection is not None, "현재 SQL 도구 관측 확보 여부"),
            policy.check("schema_available", schema is not None, "현재 테이블 스키마 확보 여부"),
        ]
        assessments = []
        matches = policy.search_window(search.matches, self.settings.top_k) if search else []

        diagnostics = CandidateDiagnostics(matches)

        def finish(code, **extra):
            return build_result(request, code, inspection=inspection, schema=schema,
                                context_checks=context, assessments=assessments, errors=errors,
                                case_matches=matches, diagnostics=diagnostics, **extra)

        if not inspection:
            return finish("INSUFFICIENT_EVIDENCE")
        if (inspection.target_id != current.target_id or inspection.request_hash != identity):
            return finish("INSUFFICIENT_EVIDENCE")
        if not policy.fresh(inspection.observed_at, datetime.now(timezone.utc),
                            policy.evidence_age(inspection, self.settings)):
            return finish("INSUFFICIENT_EVIDENCE")
        if inspection.primary_wait in {"lock", "other"} or inspection.blocking_pids:
            return finish("OPERATIONAL_CAUSE")
        if not schema or search is None:
            return finish("RETRIEVAL_UNAVAILABLE")
        if not policy.no_failure(context):
            return finish("INSUFFICIENT_EVIDENCE")
        if not matches:
            return finish("NO_RELEVANT_CASE")
        eligible = []
        if compatibility is None:
            compatibility = {}
        for match in matches:
            assessment = self.assess_case(match, request, inspection, schema, errors, compatibility, search)
            assessments.append(assessment)
            diagnostics.assess(assessment)
            if policy.case_eligible(assessment.checks):
                eligible.append((match.case, assessment))
        if not eligible:
            unknown = any(c.status == "unknown" for a in assessments for c in a.checks)
            return finish("INSUFFICIENT_EVIDENCE" if unknown else "CASE_NOT_APPLICABLE")
        eligible = policy.rank_cases(eligible, current)
        code = "GENERATION_FAILED"
        last_verification = None
        last_checks = []
        fallback = None
        rejected_candidates = {}
        verified_candidates = []
        verified_sql = set()
        primary_checks = []

        def seconds_left():
            return deadline - monotonic()

        # Give each distinct case its first turn before spending spare calls on corrections.
        pending = deque((case, assessment, None) for case, assessment in eligible[:MAX_GENERATION_ATTEMPTS])
        templates = {}
        for case, _ in eligible[:MAX_GENERATION_ATTEMPTS]:
            try:
                templates[case.case_id] = fingerprint(case.tuned_sql, template=True)
            except ValueError:
                # Malformed reference SQL is handled by the proposal adapter for this case.
                continue
        generation_failures = {}
        for _ in range(MAX_GENERATION_ATTEMPTS):
            if not pending or len(verified_candidates) >= MAX_CANDIDATES:
                break
            case, assessment, retry_reason = pending.popleft()
            applicability_verified = policy.passed(context + assessment.checks)
            use_comparison = bool(applicability_verified and (
                self.settings.comparison_mcp_url or getattr(self.tools, "session_bound", False)))
            can_return_partial = bool(verified_candidates or (fallback and fallback[0] not in rejected_candidates))
            if seconds_left() <= 0:
                diagnostics.stop = "time_budget"
                errors.append({"dependency": "generation", "message": "request budget exhausted"})
                break
            if can_return_partial:
                verification_budget = self._verification_budget_seconds(use_comparison)
                if seconds_left() < self.settings.timeout_seconds + verification_budget:
                    diagnostics.stop = "time_budget"
                    break
            model_input = {"request": request.model_dump(mode="json"),
                           "inspection": inspection.model_dump(mode="json"), "schema": schema.model_dump(mode="json"),
                           "approved_case": case.model_dump(mode="json")}
            if retry_reason:
                model_input["retry_reason"] = retry_reason
            failure = "invalid_candidate"
            try:
                with http_budget(seconds_left):
                    proposal = self.model.propose(model_input)
                if proposal.case_id != case.case_id:
                    raise ValueError("model referenced an unselected case")
                validate_select(proposal.sql)
                validate_parameters(proposal.sql, current.parameters)
                failure = "outside_scope"
                validate_candidate_scope(current.sql, proposal.sql, case.tuned_sql, inspection.relations)
                failure = "invalid_candidate"
                candidate_sql = fingerprint(proposal.sql)
                if candidate_sql == fingerprint(current.sql):
                    raise ValueError("candidate does not change the SQL")
                if candidate_sql in verified_sql:
                    failure = "duplicate"
                    raise ValueError("already verified SQL")
                shape = fingerprint(proposal.sql, template=True)
                if shape != templates.get(case.case_id) and shape in templates.values():
                    failure = "other_template"
                    raise ValueError("proposal copies another selected case's rewrite")
            except DependencyError as exc:
                diagnostics.attempt(case.case_id, "generation_failed")
                errors.append({"dependency": exc.dependency, "message": str(exc)})
                if not retry_reason:
                    pending.append((case, assessment, "generation_failed"))
                code = "GENERATION_FAILED"
                continue
            except ValueError:
                diagnostics.attempt(case.case_id, failure)
                if not retry_reason:
                    pending.append((case, assessment, failure))
                generation_failures[case.case_id] = policy.check("candidate_sql", False,
                    "후보 SQL 구문·사례 범위·전략·중복 검사 탈락", [failure])
                code = "CANDIDATE_REJECTED"
                continue
            generation_failures.pop(case.case_id, None)
            candidate_hash = request_hash(current.target_id, proposal.sql, current.parameters)
            if candidate_hash in rejected_candidates:
                diagnostics.attempt(case.case_id, "duplicate_rejected")
                assessment.checks.append(policy.check("semantic_equivalence", False,
                    "현재 요청에서 동일한 후보의 의미 검증이 이미 실패함", [rejected_candidates[candidate_hash]]))
                code = "CANDIDATE_REJECTED"
                continue
            if seconds_left() <= 0:
                diagnostics.stop = "time_budget"
                diagnostics.attempt(case.case_id, "verification_timeout")
                errors.append({"dependency": "verifier", "kind": "unavailable", "message": "request budget exhausted"})
                if not can_return_partial:
                    fallback = (candidate_hash, proposal, None, [])
                break
            if can_return_partial and seconds_left() < self._verification_budget_seconds(use_comparison):
                diagnostics.stop = "time_budget"
                diagnostics.attempt(case.case_id, "verification_timeout")
                break
            verification_request = {**base, "candidate_sql": proposal.sql, "candidate_hash": candidate_hash,
                "snapshot_id": inspection.snapshot_id, "case_id": case.case_id,
                "allowed_relations": [r.model_dump() for r in inspection.relations],
                "semantic_notes": case.semantic_notes}
            try:
                with http_budget(seconds_left):
                    if use_comparison:
                        verified = self.tools.compare(verification_request)
                    else:
                        verified = self.tools.verify({**verification_request, "execute": False})
            except DependencyError as exc:
                errors.append({"dependency": exc.dependency, "message": str(exc), "kind": exc.kind})
                diagnostics.attempt(case.case_id, "verification_unknown" if exc.kind == "unavailable"
                                    else "verification_failed")
                code = "VERIFICATION_UNAVAILABLE" if exc.kind == "unavailable" else "CANDIDATE_REJECTED"
                assessment.checks.append(policy.check("semantic_verification", None, "검증 서비스를 사용할 수 없어 미검증 후보로만 제공"))
                if exc.kind == "unavailable" and fallback is None:
                    fallback = (candidate_hash, proposal, None, [])
                continue
            checks = policy.verification_checks(verified, request, proposal, inspection, self.settings)
            assessment.checks.extend(checks)
            last_verification, last_checks = verified, checks
            if verified.semantics == "failed" and policy.passed(checks[:2]):
                rejected_candidates[candidate_hash] = verified.evidence_id
            if policy.passed(checks):
                diagnostics.attempt(case.case_id, "verified" if applicability_verified else "applicability_unknown")
                if applicability_verified:
                    if not verified_candidates:
                        primary_checks = checks
                    verified_candidates.append(VerifiedCandidate(proposal=proposal, verification=verified))
                    verified_sql.add(candidate_sql)
                elif fallback is None or fallback[2] is None or fallback[2].semantics != "passed":
                    fallback = (candidate_hash, proposal, verified, checks)
                continue
            # A failed/mismatched/stale verification is never relabelled as unverified.
            unknown = policy.passed(checks[:2]) and verified.semantics == "unknown"
            diagnostics.attempt(case.case_id, "verification_unknown" if unknown else "verification_failed")
            if unknown and fallback is None:
                fallback = (candidate_hash, proposal, verified, checks)
            code = "CANDIDATE_REJECTED"
        if diagnostics.stop is None and (pending or len(eligible) > MAX_GENERATION_ATTEMPTS):
            diagnostics.stop = "candidate_limit" if len(verified_candidates) >= MAX_CANDIDATES else "attempt_limit"
        # Attempt failures must not invalidate a later successful correction of the same case.
        for _, assessment in eligible:
            if assessment.case_id in generation_failures:
                assessment.checks.append(generation_failures[assessment.case_id])
        if verified_candidates:
            primary = verified_candidates[0]
            reason = "RESULT_COMPARISON_PASSED" if primary.verification.method == "result_comparison" else "APPLICABLE_CASE"
            return finish(reason, candidate=primary.proposal, verification=primary.verification,
                          verification_checks=primary_checks, candidates=verified_candidates)
        if fallback and fallback[0] not in rejected_candidates:
            _, proposal, verified, checks = fallback
            return finish("UNVERIFIED_CANDIDATE", candidate=proposal, verification=verified,
                          verification_checks=checks, candidate_status="candidate_unverified")
        return finish(code, verification=last_verification, verification_checks=last_checks)
