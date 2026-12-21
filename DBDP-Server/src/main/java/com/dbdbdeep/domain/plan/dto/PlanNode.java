package com.dbdbdeep.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import lombok.Builder;

/**
 * 화면용 실행계획 노드. 원본에 없는 값은 null.
 * 예상 계획에는 실측값·버퍼·selfTimeMs·timePercent·rowEstimateRatio가 모두 null이다.
 */
@Schema(description = "화면용 실행계획 노드. 원본에 없는 값은 null")
@Builder(toBuilder = true)
public record PlanNode(
        // 위치
        @Schema(description = "노드 번호. 위에서부터 전위 순회 순서로 1부터") int id,
        @Schema(description = "트리 깊이. 루트는 0") int depth,
        @Schema(description = "부모와의 관계(Outer, Inner, InitPlan, SubPlan 등)") String parentRelationship,
        @Schema(description = "InitPlan·SubPlan 이름(예: SubPlan 1)") String subplanName,
        // 종류·대상
        @Schema(description = "노드 종류(Seq Scan, Hash Join, Sort 등)") String nodeType,
        @Schema(description = "조인 종류(Inner, Left, Semi, Anti 등)") String joinType,
        @Schema(description = "집계 방식(Plain, Sorted, Hashed, Mixed)") String strategy,
        @Schema(description = "읽는 테이블") String relationName,
        @Schema(description = "테이블 스키마") String schema,
        @Schema(description = "쿼리에서 쓴 테이블 별칭") String alias,
        @Schema(description = "사용한 인덱스") String indexName,
        @Schema(description = "CTE Scan이 읽는 WITH 이름") String cteName,
        @Schema(description = "인덱스 스캔 방향(Forward, Backward)") String scanDirection,
        @Schema(description = "병렬 실행용 노드 여부") Boolean parallelAware,
        // 조건식
        @Schema(description = "필터 조건") String filter,
        @Schema(description = "인덱스로 찾는 조건") String indexCond,
        @Schema(description = "Bitmap Heap Scan에서 다시 확인하는 조건") String recheckCond,
        @Schema(description = "해시 조인 조건") String hashCond,
        @Schema(description = "머지 조인 조건") String mergeCond,
        @Schema(description = "조인 뒤 거르는 조건") String joinFilter,
        @Schema(description = "정렬 키") List<String> sortKey,
        @Schema(description = "GROUP BY 키") List<String> groupKey,
        // 예상값
        @Schema(description = "첫 행까지 예상 비용(누적)") Double startupCost,
        @Schema(description = "예상 총비용(자식 포함 누적)") Double totalCost,
        @Schema(description = "예상 행 수(loop 1회 기준)") Long planRows,
        @Schema(description = "예상 행 너비(byte)") Integer planWidth,
        // 실측값 (actualTotalTimeMs·actualRows·rowsRemovedBy*는 loops를 반영한 노드 전체 값, planRows만 1회 기준)
        @Schema(description = "실측 첫 행까지 시간(ms, loop 1회 평균). 예상 계획은 null") Double actualStartupTimeMs,
        @Schema(description = "실측 총시간(ms). loops를 곱하고 병렬이면 프로세스 수로 나눈 자식 포함 값. 예상 계획은 null") Double actualTotalTimeMs,
        @Schema(description = "실측 행 수(loops 반영 합계, 1회 기준은 loops로 나눈다). 예상 계획은 null") Long actualRows,
        @Schema(description = "실행 횟수") Long loops,
        @Schema(description = "필터로 버린 행 수(loops 반영 합계). 1회 기준은 loops로 나눈다") Long rowsRemovedByFilter,
        @Schema(description = "조인 필터로 버린 행 수(loops 반영 합계)") Long rowsRemovedByJoinFilter,
        @Schema(description = "인덱스 재확인으로 버린 행 수(loops 반영 합계)") Long rowsRemovedByIndexRecheck,
        @Schema(description = "Index Only Scan에서 테이블까지 읽은 횟수. 많으면 VACUUM 필요") Long heapFetches,
        // 버퍼·I/O (자식 포함 누적값)
        @Schema(description = "공유 버퍼에서 찾은 블록 수(자식 포함)") Long sharedHitBlocks,
        @Schema(description = "디스크에서 읽은 블록 수(자식 포함)") Long sharedReadBlocks,
        @Schema(description = "변경한 공유 블록 수") Long sharedDirtiedBlocks,
        @Schema(description = "디스크에 쓴 공유 블록 수") Long sharedWrittenBlocks,
        @Schema(description = "임시 테이블 버퍼에서 찾은 블록 수") Long localHitBlocks,
        @Schema(description = "임시 테이블 블록을 디스크에서 읽은 수") Long localReadBlocks,
        @Schema(description = "임시 파일에서 읽은 블록 수") Long tempReadBlocks,
        @Schema(description = "임시 파일에 쓴 블록 수") Long tempWrittenBlocks,
        @Schema(description = "블록 읽기 시간(ms). track_io_timing이 꺼져 있으면 null") Double ioReadTimeMs,
        @Schema(description = "블록 쓰기 시간(ms). track_io_timing이 꺼져 있으면 null") Double ioWriteTimeMs,
        // 정렬·해시
        @Schema(description = "정렬 방식(quicksort, top-N heapsort, external merge 등)") String sortMethod,
        @Schema(description = "정렬에 쓴 메모리·디스크(KB)") Long sortSpaceKb,
        @Schema(description = "정렬 장소. Disk면 디스크 정렬") String sortSpaceType,
        @Schema(description = "해시 버킷 수") Long hashBuckets,
        @Schema(description = "해시 배치 수. 1보다 크면 메모리 부족") Long hashBatches,
        @Schema(description = "처음 계획한 해시 배치 수") Long originalHashBatches,
        @Schema(description = "해시 테이블 최대 메모리(KB)") Long hashPeakMemoryKb,
        // 병렬
        @Schema(description = "계획한 병렬 Worker 수") Integer workersPlanned,
        @Schema(description = "실제로 뜬 병렬 Worker 수") Integer workersLaunched,
        @Schema(description = "병렬 Worker별 실측값") List<PlanWorker> workers,
        // 계산값
        @Schema(description = "이 노드만의 시간(ms) = 노드 시간 − 자식 시간(0 미만은 0). 예상 계획은 null") Double selfTimeMs,
        @Schema(description = "전체 실행 시간 중 이 노드의 비율(%). 병목 색칠에 사용. 예상 계획은 null") Double timePercent,
        @Schema(description = "이 노드만의 예상 비용 = 노드 비용 − 자식 비용") Double selfCost,
        @Schema(description = "전체 예상 비용 중 이 노드의 비율(%). 예상 계획의 병목 색칠에 사용") Double costPercent,
        @Schema(description = "실제 행 ÷ 예상 행. 1에서 멀수록 통계가 틀림. 예상 계획은 null") Double rowEstimateRatio,
        @Schema(description = "이 노드의 경고 코드. PlanWarning 참고") List<PlanWarning> warnings,
        // 트리
        @Schema(description = "이 노드에 해당하는 SQL 위치(#117). 화면에 보여 주는 sql 기준 [start, end) 글자 위치. "
                + "못 찾으면 빈 배열, SQL 없이 변환했으면 null", nullable = true) List<SqlSpan> sqlSpans,
        @Schema(description = "자식 노드") List<PlanNode> children
) {

    /** SQL 원문의 글자 위치 [start, end) */
    public record SqlSpan(int start, int end) {
    }
}
