package com.dbdbdeep.domain.pipeline.dto;

import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import io.swagger.v3.oas.annotations.media.Schema;

/** 분석 단계 하나의 메타 정보 */
@Schema(description = "분석 단계 메타 정보")
public record StageMeta(
        @Schema(description = "단계 순서. StageEvent.seq와 같다") int seq,
        @Schema(description = "단계 코드. StageEvent.stage와 같다") AnalysisStage stage,
        @Schema(description = "화면 표시 이름") String label,
        @Schema(description = "단계 설명") String description
) {

    /** enum → 메타 */
    public static StageMeta from(AnalysisStage stage) {
        return new StageMeta(stage.getSeq(), stage, stage.getLabel(), stage.getDescription());
    }
}
