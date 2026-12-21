package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.report.entity.DecisionChoice;
import java.time.OffsetDateTime;

/** 결정 이력 1건 */
public record ReportDecisionView(ReportPerson actor, DecisionChoice choice, String comment, int reportVersion,
                                 String targetHash, OffsetDateTime decidedAt,
                                 @io.swagger.v3.oas.annotations.media.Schema(description = "APPROVE에서 승인한 후보 ID(#260). 그 밖의 결정과 이 기능 전 이력은 null",
                                         nullable = true) String candidateId) {
}
