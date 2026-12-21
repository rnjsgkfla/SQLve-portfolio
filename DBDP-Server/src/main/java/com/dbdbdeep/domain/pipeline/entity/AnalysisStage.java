package com.dbdbdeep.domain.pipeline.entity;

import lombok.Getter;
import lombok.RequiredArgsConstructor;

/**
 * 분석 단계. seq는 단계 순서이자 단계 로그의 순번이다(계획 5.5절).
 * 이름·설명은 단계 메타 API로 내려가 프론트가 단계를 하드코딩하지 않게 한다.
 */
@Getter
@RequiredArgsConstructor
public enum AnalysisStage {
    INPUT_RECEIVED(1, "접수", "SQL 안전 검사(SELECT만 허용)를 통과하고 분석을 시작합니다."),
    PLAN_ESTIMATED(2, "예상 실행계획", "EXPLAIN으로 쿼리를 실행하지 않고 예상 실행계획을 가져옵니다."),
    PLAN_MEASURED(3, "실측 실행계획",
            "EXPLAIN ANALYZE로 쿼리를 실제 실행해 측정합니다. 운영 DB이거나 시간이 초과되면 건너뜁니다."),
    DIAGNOSIS(4, "AI 진단", "실행계획과 스키마 정보로 병목 원인을 진단합니다."),
    VERIFICATION(5, "Rewrite 분기", "튜닝이 필요하면 Rewrite를 호출하고, 후보·검증 상태 또는 미완료 이유를 보고서 단계에 전달합니다."),
    REPORT(6, "보고서", "저장된 보고서 입력으로 공통 보고서를 만듭니다. 보고서 서버 장애 시에도 입력은 조회할 수 있습니다."),
    DONE(7, "완료", "분석이 끝났습니다.");

    private final int seq;
    private final String label;
    private final String description;
}
