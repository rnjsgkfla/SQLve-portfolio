package com.dbdbdeep.domain.querycatalog.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

@Schema(description = "쿼리 불러오기 창의 폴더 트리. 서비스 쿼리 전부(개수 제한 없음). 추천 값은 고른 뒤 상세 조회로 받는다")
public record ServiceQueryTreeView(
        @Schema(description = "폴더 이름순, 폴더가 없는 쿼리는 끝의 \"미분류\"") List<Folder> folders) {

    @Schema(description = "폴더 하나")
    public record Folder(
            @Schema(description = "폴더 이름") String name,
            @Schema(description = "폴더 안 쿼리, 이름순") List<File> files) {
    }

    @Schema(description = "트리의 쿼리 하나")
    public record File(
            @Schema(description = "쿼리 id(지문). 상세 조회 GET /api/services/{serviceId}/queries/{id}에 쓴다") String id,
            @Schema(description = "JPA식 이름") String name,
            @Schema(description = "값 자리가 $1, $2로 남은 문장(실제 값 없음). 화면 가리기가 켜져 있으면 남은 리터럴도 가린다. 이름과 함께 트리 검색에 쓴다", nullable = true) String sql,
            @Schema(description = "sql에 $n 자리가 있으면 true") boolean hasParameters,
            @Schema(description = "명령(select, update ...). select가 아니면 분석할 수 없다") String command,
            @Schema(description = "마지막으로 실행이 늘어난 수집 시각(최근 7일). 실행 기록이 없으면 null", nullable = true)
            Instant lastSeen) {
    }
}
