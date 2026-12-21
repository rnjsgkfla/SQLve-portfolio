"""Opt-in internal DBA report replay; the primary response never depends on this worker."""
import hashlib
import json
import logging
import os
import re
import tempfile
import time
from contextvars import ContextVar
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

import httpx
from pydantic import ValidationError
from pglast import parse_sql, scan
from pglast.stream import RawStream

from case_store import bge
from case_store.shadow import slots, workers
from case_store import shadow_policy as policy
from rewrite.core import reuse
from rewrite.core.f11 import flatten, from_summary
from rewrite.core.search_views import fragment_sql
from case_store.shadow_models import ApprovedCase, CaseMatch
from rewrite.tools.sql import fingerprint, request_hash, validate_candidate_scope, validate_parameters, validate_select

log = logging.getLogger("uvicorn.error.retriever_shadow")
pending = ContextVar("rewrite_shadow_context", default=None)


def capture(request, inspection, schema, search):
    state = pending.get()
    if state is not None:
        state.update(request=request, inspection=inspection, schema=schema, search=search)


def retrieve_texts(current, inspection, summary, directory):
    full = from_summary(current.sql, summary)
    texts = {'whole': full}
    fragments = fragment_sql(current.sql)
    if not fragments:
        return texts, 'no_fragment_evidence'
    try:
        observation = summary.get('fragment_observation')
        if observation is not None:
            if (observation['request_hash'] != inspection.request_hash
                    or observation['snapshot_id'] != inspection.snapshot_id):
                return texts, 'fragment_identity_mismatch'
            parts = {}
            for part, sql in fragments.items():
                view = observation['views'][part]
                if view['sql_hash'] != fingerprint(sql):
                    return texts, 'fragment_sql_mismatch'
                parts[part] = from_summary(sql, view['summary'])
            return {**texts, **parts}, 'whole_and_fragments'
        bundle = summary.get('fragment_evidence')
        if bundle is None:
            if not directory:
                return texts, 'no_fragment_evidence'
            path = Path(directory)/(inspection.request_hash+'.json')
            try:
                bundle = json.loads(path.read_text())
            except FileNotFoundError:
                return texts, 'no_fragment_evidence'
        if (bundle['request_hash'] != inspection.request_hash or bundle['snapshot_id'] != inspection.snapshot_id
                or bundle['schema_revision'] != inspection.schema_revision):
            return texts, 'fragment_identity_mismatch'
        parts = {}
        for part,sql in fragments.items():
            entry = bundle['views'][part]
            if fingerprint(entry['sql']) != fingerprint(sql):
                return texts,'fragment_sql_mismatch'
            parts[part] = from_summary(sql, entry['summary'])
        return {**texts, **parts}, 'whole_and_fragments'
    except (TypeError, ValueError, KeyError, OSError, AttributeError):
        return texts,'incomplete_fragment_evidence'


def merge(a,b):
    from itertools import zip_longest
    seen={}
    for pair in zip_longest(a,b):
        for key in pair:
            if key is not None:
                seen.setdefault(key,None)
    return list(seen)[:20]


def search_bank(target, texts, settings):
    ranks, docs = {}, {}
    url = settings.knowledge_url.rstrip("/") + "/v1/cases/search"
    with httpx.Client(timeout=8.0, follow_redirects=False) as client:
        for part, text in texts.items():
            response = client.post(url, headers={"X-API-Key":settings.service_key}, json={
                "target_id":target, "embedding_model":bge.MODEL, "dimensions":bge.DIM,
                "vector":bge.encode(text), "top_k":20, "approval_status":"approved"})
            response.raise_for_status()
            result = response.json()
            if (result.get("shadow_index_ready") is not True or result.get("embedding_model") != bge.MODEL
                    or result.get("dimensions") != bge.DIM or result.get("preprocessing_version") != bge.VERSION):
                raise ValueError("BGE partition unavailable")
            ids = []
            for match in result["matches"]:
                case = match["case"]
                if case["target_id"] != target or case["case_id"] in ids:
                    raise ValueError("inconsistent BGE search response")
                ids.append(case["case_id"])
                docs[case["case_id"]] = case
            ranks[part] = ids
    order=ranks['whole']
    if 'outer' in ranks:
        order=merge(merge(ranks['outer'],ranks['predicate']),order)
    return supported_cases(order, docs)


def supported_cases(order, docs):
    cases = []
    for case_id in order:
        try:
            cases.append(ApprovedCase.model_validate(docs[case_id]))
        except ValidationError:
            # An unsupported wire contract cannot authorize a rewrite.
            continue
    if len(cases) != len(order):
        log.info("candidate_shadow skipped %d incompatible cases", len(order) - len(cases))
    return cases


def sql_changes(original, candidate):
    def tokens(sql):
        canonical = RawStream()(parse_sql(sql)[0].stmt)
        return [canonical[t.start:t.end+1] for t in scan(canonical)]
    before, after = tokens(original), tokens(candidate)
    return [dict(original_token_offset=i, before=' '.join(before[i:j]), after=' '.join(after[x:y]))
            for tag,i,j,x,y in SequenceMatcher(None,before,after,autojunk=False).get_opcodes()
            if tag != 'equal']


def shortlist(request,inspection,schema,cases,settings):
    current=request.reports[0]
    if not policy.passed(policy.context_checks(request,inspection,schema,settings)):
        return [],'insufficient_context'
    intent=current.report.get('intent') if current.source=='query_check' else None
    intent_status='assessed'
    forbidden=set()
    if intent:
        normalized=' '.join(intent.split()).rstrip('.!')
        # Restrict automatic interpretation to an unambiguous complete instruction.
        match=re.fullmatch(r'(COUNT_TO_EXISTS|EXTREMA_DISTINCT|INT_TEXT_FILTER)\s*(?:적용\s*)?금지',normalized,re.I)
        if match:
            forbidden.add(match.group(1).upper())
        elif normalized not in ('결과를 유지하면서 성능을 개선해줘','결과를 유지하면서 성능을 개선해 주세요','성능 최적화'):
            intent_status='intent_review_required'
    groups={}
    for case in cases:
        if case.strategy.upper() in forbidden or (case.pattern and case.pattern.rule.upper() in forbidden):
            continue
        match=CaseMatch(case=case,score=0)
        if not policy.passed(policy.assess(match,request,inspection,schema,reuse_level=3).checks):
            continue
        try:
            sql=(reuse.approved_transform(case,current,inspection,schema)
                 if case.scope=='rewrite_pattern' else case.tuned_sql)
            validate_select(sql)
            validate_parameters(sql,current.parameters)
            validate_candidate_scope(current.sql,sql,case.tuned_sql,inspection.relations)
            key=(case.strategy,fingerprint(sql))
            if key[1]==fingerprint(current.sql) or not reuse.candidate_allowed(case,current,inspection,schema,sql):
                continue
        except ValueError:
            continue
        if key not in groups:
            groups[key]=dict(technique=case.strategy,candidate_sql=sql,changes=sql_changes(current.sql,sql),
                             verification='approval_scope_only',evidence_ids=[])
        groups[key]['evidence_ids'].append(case.case_id)
    return list(groups.values())[:5],intent_status


def publish(report, directory):
    folder=Path(directory)
    folder.mkdir(parents=True,exist_ok=True,mode=0o700)
    with tempfile.NamedTemporaryFile(dir=folder,mode='w',encoding='utf-8',delete=False) as f:
        try:
            json.dump(report,f,ensure_ascii=False)
            f.flush()
            identity = [report[k] for k in ('source','target','report_id','request_hash')]
            digest = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
            os.replace(f.name,folder/(digest+'.json'))
        finally:
            Path(f.name).unlink(missing_ok=True)


def compare(state,primary,started,primary_ms,settings):
    request=state['request'];current=request.reports[0]
    inspection=state['inspection'];schema=state['schema']
    report=dict(source=current.source,request_hash=request_hash(current.target_id,current.sql,current.parameters),
                target=current.target_id,report_id=current.report_id,primary_report_ms=round(primary_ms),
                primary_status=primary.reason_code,primary_candidate_sql=[c.proposal.sql for c in primary.candidates]
                if primary.candidates else ([primary.candidate.sql] if primary.candidate else []),
                primary_case_ids=[m.case.case_id for m in state['search'].matches[:20]] if state['search'] else [],
                candidates=[],mode='unavailable',status='insufficient_context')
    if inspection and schema and inspection.request_hash==report['request_hash'] and inspection.target_id==current.target_id:
        summary=((current.report.get('plan') if current.source=='monitoring' else
                  (inspection.measured_plan or {}).get('Summary')))
        try:
            texts,report['mode']=retrieve_texts(current,inspection,summary,os.getenv('REWRITE_BGE_PLAN_DIR'))
            observation = (summary or {}).get('fragment_observation') or {}
            report['fragment_collection_ms'] = observation.get('elapsed_ms')
            measured=(inspection.measured_plan or {}).get('Plan')
            if measured and 'max_loops' not in inspection.metrics:
                loops=max(n['Actual Loops'] for n in flatten(measured))
                inspection=inspection.model_copy(update={'metrics':{**inspection.metrics,'max_loops':loops}})
            cases=search_bank(current.target_id,texts,settings)
            report['retrieved_ids']=[c.case_id for c in cases]
            report['retrieval_overlap20']=len(set(report['primary_case_ids']) & set(report['retrieved_ids']))
            report['candidates'],report['status']=shortlist(request,inspection,schema,cases,settings)
            if report['status']=='intent_review_required':
                report['intent_review_candidates']=report['candidates']
                report['candidates']=[]
        except (ValueError,KeyError,TypeError,OSError,httpx.HTTPError) as exc:
            report['status']='unavailable_'+type(exc).__name__
    if (report['status'] != 'assessed' or state['search'] is None
            or primary.reason_code in {'RETRIEVAL_UNAVAILABLE','GENERATION_FAILED','VERIFICATION_UNAVAILABLE'}):
        log.info("candidate_shadow skipped source=%s status=%s primary=%s",
                 current.source,report['status'],primary.reason_code)
        return report

    strategies = {m.case.case_id:m.case.strategy for m in state['search'].matches}
    proposals = [(v.proposal,v.verification) for v in primary.candidates]
    if not proposals and primary.candidate:
        proposals = [(primary.candidate,primary.verification)]
    primary_cards = [
        dict(technique=strategies[p.case_id], candidate_sql=p.sql, evidence_ids=[p.case_id],
             verification=v.semantics if v else 'not_run', reason=p.reason)
        for p,v in proposals]
    def key(card):
        return card['technique'].upper(), fingerprint(card['candidate_sql'])
    primary_keys = {key(card) for card in primary_cards}
    shadow_keys = {key(card) for card in report['candidates']}
    if primary_keys != shadow_keys:
        for cards,other in ((primary_cards,shadow_keys),(report['candidates'],primary_keys)):
            for card in cards:
                card['shared'] = key(card) in other
        report.update(original_sql=current.sql, primary_cards=primary_cards,
                      primary_model=settings.embedding_model, shadow_model=bge.MODEL,
                      report_elapsed_ms=round((time.monotonic()-started)*1000),
                      measured_at=datetime.now(timezone.utc).isoformat())
        publish(report,os.environ['REWRITE_BGE_REPORT_DIR'])
    return report


def enqueue(state,primary,started,settings):
    if not state or not slots.acquire(blocking=False):
        log.info("candidate_shadow skipped (no context or busy)")
        return
    primary_ms=(time.monotonic()-started)*1000
    def task():
        try:
            compare(state,primary,started,primary_ms,settings)
        except Exception as exc:
            log.warning("candidate_shadow skipped reason=%s",type(exc).__name__)
        finally:
            slots.release()
    try:
        workers.submit(task)
    except RuntimeError:
        slots.release()
