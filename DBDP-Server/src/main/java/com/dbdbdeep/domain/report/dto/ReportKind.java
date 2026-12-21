package com.dbdbdeep.domain.report.dto;

/**
 * 보고서 종류(#160). 화면은 이 값으로 보고서 UI를 나눈다. 저장하지 않고 보고서를 읽을 때 계산한다.
 *
 * <ul>
 *   <li>REWRITE: 재작성 후보가 있는 보고서(report.rewrite.candidate가 있음, 미검증 후보 포함)</li>
 *   <li>DIAGNOSIS: 그 밖의 모든 보고서(재작성 불필요 SQL 점검, Rewrite 후보 없음·실패, 자원·인프라 장애)</li>
 * </ul>
 * sourceType·sourceId로 나누지 않는다: Rewrite를 불렀지만 후보가 없는 보고서도 sourceType=rewrite이고,
 * 장애에서 시작해도 원인이 SQL이면 sourceType=rewrite가 된다.
 */
public enum ReportKind {
    REWRITE,
    DIAGNOSIS;

    public static ReportKind of(boolean hasCandidate) {
        return hasCandidate ? REWRITE : DIAGNOSIS;
    }
}
