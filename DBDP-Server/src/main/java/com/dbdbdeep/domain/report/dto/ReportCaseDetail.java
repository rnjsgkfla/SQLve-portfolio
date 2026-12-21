package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

/** 보고서 후보가 참고한 승인 사례의 상세(#124). 사례 저장소(case_store.tuning_cases)에서 읽는다 */
@Schema(description = "참고한 튜닝 사례 상세. 후보가 없거나 사례를 찾지 못하면 보고서 응답의 caseDetail이 null")
public record ReportCaseDetail(
        @Schema(description = "사례 ID") String caseId,
        @Schema(description = "승인 상태(approved · revoked 등). 보고서 생성 뒤 철회됐을 수 있다") String approvalStatus,
        @Schema(description = "승인자") String approvedBy,
        @Schema(description = "승인 시각") OffsetDateTime approvedAt,
        @Schema(description = "튜닝 방식") String strategy,
        @Schema(description = "사례 설명") String explanation,
        @Schema(description = "사례가 다룬 병목") List<String> bottlenecks,
        @Schema(description = "승인한 대상(기본 대상 default 또는 연결 UUID)") String targetId,
        @Schema(description = "사례에 기록된 DB 식별자. 없으면 null") String dbKey,
        @Schema(description = "이번 검색에서의 유사도(0~1). 보고서에 없으면 null") Double retrievalScore,
        @Schema(description = "사례 검증 때 원본 실행시간 중앙값(ms). 기록이 없으면 null") Double originalMs,
        @Schema(description = "사례 검증 때 튜닝 SQL 실행시간 중앙값(ms). 기록이 없으면 null") Double tunedMs
) {

    /** 설명의 상수를 가린 사본 */
    public ReportCaseDetail masked() {
        return explanation == null ? this : new ReportCaseDetail(caseId, approvalStatus, approvedBy, approvedAt, strategy,
                com.dbdbdeep.global.sql.SqlMasker.message(explanation), bottlenecks, targetId, dbKey, retrievalScore,
                originalMs, tunedMs);
    }
}
