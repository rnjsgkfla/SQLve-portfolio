package com.dbdbdeep.domain.dashboard.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

/** 어느 시각의 활성 세션 표(#178). 모양은 /dashboard의 slowQueries·lockWaits와 같다 */
@Schema(description = "고른 시각에 가장 가까운 1분 스냅샷의 세션 표")
public record SessionSnapshotView(
        @Schema(description = "요청한 시각") OffsetDateTime requestedAt,
        @Schema(description = "실제로 쓴 스냅샷 시각(요청 시각 ±90초 안)") OffsetDateTime snapshotAt,
        @Schema(description = "오래 실행 중인 쿼리. 문장은 가린 값·앞 500자, sql·sqlRef는 항상 null(지난 문장은 분석으로 넘기지 않음)")
        List<DashboardOverview.SlowQuery> slowQueries,
        List<DashboardOverview.LockWait> lockWaits,
        @Schema(description = "방치된 트랜잭션 수") int idleInTransaction) {
}
