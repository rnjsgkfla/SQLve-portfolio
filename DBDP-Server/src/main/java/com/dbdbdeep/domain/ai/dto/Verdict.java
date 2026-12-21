package com.dbdbdeep.domain.ai.dto;

/** AI 판정. stub·http 모드는 NORMAL·FIX만, query-check 모드는 4분류 */
public enum Verdict {
    /** 정상. 가벼운 경고는 근거(signals)로만 보여줌 */
    NORMAL,
    /** 수정 대상(쿼리 재작성 권고). 비슷한 튜닝 사례 검색과 개선 후보 생성으로 넘어감 */
    FIX,
    /** 쿼리 재작성보다 운영 조치나 DBA 판단이 먼저임(예: SELECT를 막는 잠금). query-check 결론 ops_action */
    OPS_ACTION,
    /** 근거가 부족해 자동으로 결론 내지 않음(예: 접속 실패, 실행계획 없음). query-check 결론 needs_review */
    NEEDS_REVIEW
}
