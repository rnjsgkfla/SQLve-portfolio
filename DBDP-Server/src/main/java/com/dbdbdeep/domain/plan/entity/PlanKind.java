package com.dbdbdeep.domain.plan.entity;

/** 실행계획 종류. ESTIMATED는 EXPLAIN, MEASURED는 EXPLAIN ANALYZE 결과. CANDIDATE_MEASURED는 Rewrite 후보 SQL의 EXPLAIN ANALYZE(#150). */
public enum PlanKind {
    ESTIMATED,
    MEASURED,
    CANDIDATE_MEASURED
}
