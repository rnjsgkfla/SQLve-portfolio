package com.dbdbdeep.domain.history.controller;

import com.dbdbdeep.domain.history.dto.HistoryRequest;
import com.dbdbdeep.domain.history.dto.HistoryResponses.QueryHistory;
import com.dbdbdeep.domain.history.dto.HistoryResponses.TablesHistory;
import com.dbdbdeep.domain.history.service.HistoryQueryService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Query Check 이력 조회(#159). MCP 도구 서버 전용: introspect와 같은 키(tool-session.service-key, X-Service-Key)이고
 * /api 밖이라 Ingress로 나가지 않는다. 토큰은 URL에 남지 않게 본문으로 받는다.
 */
@Tag(name = "Internal: Tool session", description = "MCP 도구 세션(클러스터 내부 전용)")
@RestController
@RequestMapping("/internal/v1/tool-sessions/history")
public class InternalHistoryController {

    private final HistoryQueryService service;

    public InternalHistoryController(HistoryQueryService service) {
        this.service = service;
    }

    @Operation(summary = "쿼리 기준 이력(MCP 도구 서버 전용)",
            description = "세션의 점검 SQL과 같은 문장(상수·바인드만 다른 실행 포함)의 1분 실행 추이와 락 대기. "
                    + "queryId를 주면 이 세션의 이력 결과에 나온 그 쿼리 기준(아니면 400). "
                    + "살아 있는 query_check 세션만. 기본 최근 24시간, 최대 7일")
    @PostMapping("/query")
    public QueryHistory query(@Valid @RequestBody HistoryRequest request) {
        return service.query(request);
    }

    @Operation(summary = "테이블 기준 이력(MCP 도구 서버 전용)",
            description = "세션의 점검 SQL이 쓰는 테이블의 활동 추이, 락 대기, 그 테이블을 쓰는 쿼리. "
                    + "table은 점검 SQL의 테이블 중 하나만(아니면 400). 기본 최근 24시간, 최대 7일")
    @PostMapping("/table")
    public TablesHistory table(@Valid @RequestBody HistoryRequest request) {
        return service.table(request);
    }
}
