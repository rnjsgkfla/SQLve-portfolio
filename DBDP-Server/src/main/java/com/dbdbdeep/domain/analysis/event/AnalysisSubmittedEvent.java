package com.dbdbdeep.domain.analysis.event;

import java.util.UUID;

/**
 * 분석 요청 저장 이벤트. 저장 트랜잭션이 커밋된 뒤 파이프라인을 시작하는 데 쓴다.
 *
 * @param connectionId 대상 연결(null이면 기본 대상 DB). 분석 중 연결이 지워져도 기본 DB로 바뀌지 않게 이벤트로 넘긴다
 * @param estimatedPlanJson 접수 때 이미 받은 예상 실행계획 원본(2단계에서 다시 조회하지 않음)
 */
public record AnalysisSubmittedEvent(UUID analysisId, UUID connectionId, String estimatedPlanJson) {
}
