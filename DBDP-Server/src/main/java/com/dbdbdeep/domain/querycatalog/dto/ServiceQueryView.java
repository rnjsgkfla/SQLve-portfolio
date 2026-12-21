package com.dbdbdeep.domain.querycatalog.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

@Schema(description = "서비스 쿼리 검색 결과 하나(#196). 같은 문장(지문)은 스테이징·운영·가져오기를 합쳐 하나")
public record ServiceQueryView(
        @Schema(description = "쿼리 id(지문). 상세 조회 GET /api/services/{serviceId}/queries/{id}에 쓴다") String id,
        @Schema(description = "JPA식 이름. 가져오기로 넣은 이름, 없으면 백엔드가 지은 이름") String name,
        @Schema(description = "폴더. null이면 미분류(백엔드가 이름만 지은 쿼리)", nullable = true)
        String folder,
        @Schema(description = "입력란에 붙여 넣을 SQL. 상수가 든 실제 문장이 있으면 그것, 없으면 $n 문장. "
                + "화면 가리기가 켜져 있으면 null(sqlRef로 분석)", nullable = true) String sql,
        @Schema(description = "상수를 가린 문장(화면 표시용)") String maskedSql,
        @Schema(description = "sql이 $1 같은 자리표시를 품은 문장이면 true. 값을 넣어야 분석된다") boolean hasParameters,
        @Schema(description = "sql이 저장 길이(500자)에서 잘린 $n 문장이면 true. 그대로는 분석이 실패할 수 있다") boolean truncated,
        @Schema(description = "SQL 분석 요청(POST /api/analyses)에 sql 대신 보낼 참조. 실제 문장이 있는 조회문만, 30분 유효",
                nullable = true) String sqlRef,
        @Schema(description = "명령(select, update ...)") String command,
        @Schema(description = "쓰는 테이블") List<String> tables,
        @Schema(description = "마지막으로 실행이 늘어난 수집 시각(최근 7일). 실행 기록이 없는 쿼리(가져오기로 넣은 실행 전 쿼리 등)면 null",
                nullable = true) Instant lastSeen,
        @Schema(description = "hasParameters일 때 $n 자리마다 열·형·추천 값(#199). 상세 조회에만 채우고 검색 목록에서는 빈 목록")
        List<QueryParameterView> parameters) {
}
