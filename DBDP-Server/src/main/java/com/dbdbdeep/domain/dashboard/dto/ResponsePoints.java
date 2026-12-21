package com.dbdbdeep.domain.dashboard.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

/** 응답시간 산점도. 점 하나 = 한 쿼리의 1분 평균(#85 ①). x축은 /dashboard의 1분 값과 같은 분 끝 시각이다 */
public record ResponsePoints(
        Instant from, Instant to, long stepSeconds,
        @Schema(description = "구간 전체(모든 쿼리)의 평균 응답시간(ms). 1.5배 선은 프론트가 그린다. 끝난 SQL이 없으면 null", nullable = true)
        Double averageMs,
        @Schema(description = "점 중 가장 큰 ms. 점이 없으면 null", nullable = true) Double maxMs,
        List<Point> points) {

    @Schema(name = "ResponsePoint")
    public record Point(
            @Schema(description = "그 1분의 끝 시각") Instant at,
            @Schema(description = "DONE(끝난 쿼리). 실행 중 쿼리는 /dashboard의 slowQueries를 쓴다") String kind,
            @Schema(description = "그 1분 동안 이 쿼리의 평균 실행 시간(ms)") double ms,
            long calls,
            @Schema(description = "pg_stat_statements queryid(문자열, JS 정밀도 보호)") String queryId,
            String user,
            @Schema(description = "한 줄로 줄인 쿼리. 상수는 $n으로 바뀌어 있다") String query,
            @Schema(description = "normal · warn(평소의 1.5배 초과) · critical(2.5배 초과). 평소 = 이 쿼리의 직전 30분 평균, 없으면 구간 평균") String tone,
            @Schema(description = "분석 요청용 참조(30분 유효). $n 파라미터가 있거나 잘렸거나 SELECT가 아니면 null", nullable = true) String sqlRef,
            @Schema(description = "sqlRef가 가리키는 문장 전체(줄바꿈 유지, 화면 가림 규칙 적용). SQL 입력 화면에 채운다. sqlRef가 null이면 null(#193)", nullable = true) String maskedSql) {
    }
}
