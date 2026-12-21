package com.dbdbdeep.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/** 병렬 Worker 1개의 실측값. 원본에 없는 값은 null */
public record PlanWorker(
        @Schema(description = "Worker 번호(0부터)") Integer workerNumber,
        @Schema(description = "이 Worker의 실측 총시간(ms)") Double actualTotalTimeMs,
        @Schema(description = "이 Worker가 만든 행 수") Long actualRows,
        @Schema(description = "실행 횟수") Long loops,
        @Schema(description = "정렬 방식") String sortMethod,
        @Schema(description = "정렬에 쓴 메모리·디스크(KB)") Long sortSpaceKb,
        @Schema(description = "정렬 장소(Memory, Disk)") String sortSpaceType
) {
}
