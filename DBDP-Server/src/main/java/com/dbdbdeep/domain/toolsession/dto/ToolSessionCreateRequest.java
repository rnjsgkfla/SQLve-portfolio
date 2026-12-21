package com.dbdbdeep.domain.toolsession.dto;

import com.dbdbdeep.domain.toolsession.entity.ToolSessionPurpose;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.UUID;

/** 도구 세션 발급 요청. 대상 DB는 요청으로 받지 않고 백엔드가 정한다(analysisId의 연결, 없으면 기본 대상) */
public record ToolSessionCreateRequest(
        @NotNull ToolSessionPurpose purpose,
        /** query_check면 필수, incident면 넣지 않는다 */
        @Valid CheckSpec check,
        /** 목적별 도구를 더 좁힐 때만. 넓힐 수는 없다(MCP 도구 서버가 확인) */
        List<@NotBlank String> tools,
        /** 유효 시간(초). 없으면 tool-session.default-ttl */
        @Min(1) Integer ttlSeconds,
        /** 도구 호출 상한. 없으면 tool-session.default-max-calls */
        @Min(1) Integer maxCalls,
        /** 이 세션을 쓰는 분석. 감사 기록과 대상 DB(분석의 연결) 결정에 쓴다 */
        UUID analysisId,
        /** 대상 연결을 직접 정할 때(운영 진단, #121). 있으면 analysisId보다 먼저 쓴다 */
        UUID connectionId
) {

    public ToolSessionCreateRequest(ToolSessionPurpose purpose, CheckSpec check, List<String> tools, Integer ttlSeconds,
                                    Integer maxCalls, UUID analysisId) {
        this(purpose, check, tools, ttlSeconds, maxCalls, analysisId, null);
    }
}
