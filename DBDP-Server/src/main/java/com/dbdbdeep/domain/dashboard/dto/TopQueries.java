package com.dbdbdeep.domain.dashboard.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

/** 평균 실행 시간 상위 쿼리(#85 ②). 1분마다 지표별 상위 10개만 저장하므로 표본에 든 쿼리만 대상이다 */
public record TopQueries(Instant from, Instant to, List<Item> queries) {

    @Schema(name = "TopQuery")
    public record Item(
            @Schema(description = "pg_stat_statements queryid(문자열)") String queryId,
            String user,
            @Schema(description = "한 줄로 줄인 쿼리. 상수는 $n으로 바뀌어 있다") String query,
            @Schema(description = "구간 평균 실행 시간(ms) = 실행 시간 합 / 호출 수") double avgMs,
            @Schema(description = "1분 평균 중 가장 큰 값(ms). 한 번의 실행 최대값이 아니다") double maxMs,
            @Schema(description = "표본에 잡힌 호출 수") long calls,
            @Schema(description = "분석 요청용 참조(30분 유효). $n 파라미터가 있거나 잘렸거나 SELECT가 아니면 null", nullable = true) String sqlRef,
            @Schema(description = "sqlRef가 가리키는 문장 전체(줄바꿈 유지, 화면 가림 규칙 적용). SQL 입력 화면에 채운다. sqlRef가 null이면 null(#193)", nullable = true) String maskedSql) {
    }
}
