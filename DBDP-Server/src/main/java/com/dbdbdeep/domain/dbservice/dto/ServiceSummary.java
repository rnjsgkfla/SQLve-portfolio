package com.dbdbdeep.domain.dbservice.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.UUID;

/** 서비스 선택 화면의 카드 1장 = 서비스 1개(#183). 스테이징·운영 연결 상태를 함께 담는다 */
@Schema(description = "서비스(스테이징·운영 연결 한 쌍) 요약")
public record ServiceSummary(
        UUID serviceId,
        String name,
        @Schema(description = "설명. 없으면 null") String description,
        DbEngine engine,
        @Schema(description = "엔진 주 버전(스테이징 기준). 접속 테스트 전이면 null", nullable = true) String engineVersion,
        @Schema(description = "스테이징 연결. SQL 분석·재작성 실측에 쓴다. 예전에 운영 연결만 등록한 서비스면 null", nullable = true)
        ServiceConnectionView staging,
        @Schema(description = "운영 연결. 모니터링에 쓴다. 예전에 스테이징만 등록한 서비스면 null", nullable = true)
        ServiceConnectionView production,
        @Schema(description = "분석 요청에 쓰는 연결(스테이징, 없으면 운영). 분석 요청에는 serviceId를 넣어도 된다") UUID connectionId,
        @Schema(description = "대시보드에 쓰는 연결(운영, 없으면 스테이징)") UUID monitoringConnectionId,
        @Schema(description = "로그인한 직원이 이 서비스로 분석한 가장 최근 시각. 없으면 null", nullable = true) OffsetDateTime lastUsedAt,
        @Schema(description = "목록에서 lastUsedAt이 가장 최근인 1개만 true('최근 사용')") boolean recentlyUsed,
        @Schema(description = "테이블 수(분석 연결의 최신 스키마 수집 기준). 수집 전이면 null", nullable = true) Integer tableCount,
        @Schema(description = "전체 크기(byte). 수집 전이면 null", nullable = true) Long totalBytes,
        @Schema(description = "스키마 수집 시각. 수집 전이면 null", nullable = true) OffsetDateTime schemaCollectedAt,
        @Schema(description = "개선 필요 쿼리 수: 판정이 FIX 또는 OPS_ACTION인 분석의 서로 다른 SQL 수. 측정 전이면 null", nullable = true) Integer issueQueryCount,
        @Schema(description = "가장 최근 끝난(DONE) 분석 시각. null이면 '기준 측정 대기'", nullable = true) OffsetDateTime lastMeasuredAt
) {

    public ServiceSummary recent() {
        return new ServiceSummary(serviceId, name, description, engine, engineVersion, staging, production, connectionId,
                monitoringConnectionId, lastUsedAt, true, tableCount, totalBytes, schemaCollectedAt, issueQueryCount,
                lastMeasuredAt);
    }
}
