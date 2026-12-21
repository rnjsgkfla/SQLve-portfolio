package com.dbdbdeep.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.Map;
import lombok.Builder;

/** 실행계획 요약값. 버퍼·temp·I/O 시간은 루트 노드 값이다. 원본에 없는 값은 null */
@Schema(description = "실행계획 요약값")
@Builder
public record PlanSummary(
        @Schema(description = "루트 예상 총비용") Double totalCost,
        @Schema(description = "계획 수립 시간(ms). 예상 계획은 null") Double planningTimeMs,
        @Schema(description = "실행 시간(ms). 예상 계획은 null") Double executionTimeMs,
        @Schema(description = "공유 버퍼에서 찾은 블록 수(루트 기준, 예상 계획은 null)") Long sharedHitBlocks,
        @Schema(description = "디스크에서 읽은 블록 수(루트 기준, 예상 계획은 null)") Long sharedReadBlocks,
        @Schema(description = "임시 파일 읽기+쓰기 블록 수") Long tempBlocks,
        @Schema(description = "블록 읽기 시간 합계(ms). track_io_timing이 꺼져 있으면 null") Double ioReadTimeMs,
        @Schema(description = "노드 중 가장 큰 정렬 메모리(KB)") Long maxSortMemoryKb,
        @Schema(description = "노드 중 가장 큰 해시 메모리(KB)") Long maxHashMemoryKb,
        @Schema(description = "Seq Scan이 하나라도 있음") boolean hasSeqScan,
        @Schema(description = "Seq Scan한 테이블 목록") List<String> seqScanTables,
        @Schema(description = "디스크 정렬이 하나라도 있음") boolean hasDiskSort,
        @Schema(description = "노드 수") int nodeCount,
        @Schema(description = "최대 깊이") int maxDepth,
        @Schema(description = "병목 노드 id. 실측은 selfTimeMs, 예상은 selfCost가 가장 큰 노드") Integer slowestNodeId,
        @Schema(description = "경고 코드별 노드 수") Map<PlanWarning, Integer> warningCounts
) {
}
