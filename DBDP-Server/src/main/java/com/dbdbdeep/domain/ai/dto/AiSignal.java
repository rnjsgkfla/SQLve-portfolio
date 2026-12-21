package com.dbdbdeep.domain.ai.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/**
 * 판정 근거 1개.
 * code는 실행계획 경고 코드(PlanWarning) 이름을 기본으로 쓰고, AI가 새 코드를 더할 수 있다.
 * nodeId는 실행계획 트리의 노드 id(전체 쿼리에 대한 근거면 null).
 */
public record AiSignal(
        @Schema(description = "근거 코드. 실행계획 경고 코드(PlanWarning)를 기본으로 쓰고 AI가 새 코드를 더할 수 있음") String code,
        @Schema(description = "근거가 가리키는 실행계획 노드 id. 쿼리 전체에 대한 근거면 null") Integer nodeId,
        @Schema(description = "관련 테이블. 없으면 null") String table,
        @Schema(description = "근거 설명 문장(툴팁용)") String detail) {
}
