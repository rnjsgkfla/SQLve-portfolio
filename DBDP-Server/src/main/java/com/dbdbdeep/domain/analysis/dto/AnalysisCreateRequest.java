package com.dbdbdeep.domain.analysis.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;

/** 분석 요청 본문. sql(직접 입력)과 sqlRef(대시보드·ERD에서 가져온 쿼리) 중 하나만 보낸다 */
public record AnalysisCreateRequest(
        @Schema(description = "분석할 SELECT 문 1개. sqlRef를 보내면 비운다")
        String sql,
        @Schema(description = "대시보드 slowQueries[].sqlRef 또는 ERD relatedSlowQueries[].sqlRef. 원문은 서버에서 찾는다. "
                + "이 값으로 만든 분석은 상세·실행계획·보고서에서 SQL 상수를 가린다(화면 가리기를 켰을 때만, SQL_MASKING_ENABLED 기본 꺼짐 #135)")
        String sqlRef,
        @Schema(description = "분석할 DB 연결 id. 비우면 서버 설정의 기본 대상 DB(sqlRef면 참조의 연결)")
        UUID connectionId,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, description = "작성 의도·쿼리 개선 방향(필수, #163 #234). AI가 판단 근거로 쓴다. 예: 무엇을 줄이고 싶은지, 목표 응답 시간, 바꾸면 안 되는 결과")
        @NotBlank(message = "작성 의도를 입력하세요.")
        @Size(max = 4000, message = "intent는 4000자 이내입니다.")
        String intent,
        @Schema(description = "보고서 제목(선택, #163, 200자 이내). 보고서 화면과 내보내기 제목에 쓴다. 비우면 SQL 첫 줄")
        @Size(max = 200, message = "title은 200자 이내입니다.")
        String title
) {

    /** 제목 없이 보내는 기존 형식 */
    public AnalysisCreateRequest(String sql, String sqlRef, UUID connectionId, String intent) {
        this(sql, sqlRef, connectionId, intent, null);
    }

    /** sql만 보내는 기존 형식 */
    public AnalysisCreateRequest(String sql, UUID connectionId, String intent) {
        this(sql, null, connectionId, intent, null);
    }

    /** sql과 sqlRef 중 정확히 하나 */
    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue(message = "sql을 입력하세요. 대시보드·ERD에서 가져온 쿼리면 sqlRef만 보내세요.")
    public boolean isOneSource() {
        return hasText(sql) != hasText(sqlRef);
    }

    /** sqlRef로 보냈는지 */
    @JsonIgnore
    public boolean byRef() {
        return hasText(sqlRef);
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }
}
