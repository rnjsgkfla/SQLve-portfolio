package com.dbdbdeep.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/** 노드별 경고 코드. 판단 근거만 표시하고 진단은 AI가 한다. */
@Schema(description = "DISK_SORT 디스크 정렬 · HASH_MULTI_BATCH 해시 여러 배치 · TEMP_IO 임시 파일 사용 · ROW_ESTIMATE_OFF 실제/예상 행 10배 이상 차이 · SEQ_SCAN_LARGE 10만 행 이상 Seq Scan · ROWS_REMOVED_HIGH 필터로 버린 행이 남은 행의 10배 이상 · WORKERS_NOT_LAUNCHED 병렬 Worker 일부 미실행")
public enum PlanWarning {
    /** 정렬이 메모리에 다 들어가지 않아 디스크를 씀 */
    DISK_SORT,
    /** 해시 테이블이 메모리에 다 들어가지 않아 여러 배치로 나뉨 */
    HASH_MULTI_BATCH,
    /** 이 노드가 임시 파일을 읽거나 씀 */
    TEMP_IO,
    /** 실제 행 수가 예상과 크게 다름 */
    ROW_ESTIMATE_OFF,
    /** 많은 행을 읽는 Seq Scan */
    SEQ_SCAN_LARGE,
    /** 읽은 행보다 필터로 버린 행이 훨씬 많음 */
    ROWS_REMOVED_HIGH,
    /** 계획한 병렬 Worker가 다 뜨지 않음 */
    WORKERS_NOT_LAUNCHED
}
