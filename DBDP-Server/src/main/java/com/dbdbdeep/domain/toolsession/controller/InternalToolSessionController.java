package com.dbdbdeep.domain.toolsession.controller;

import com.dbdbdeep.domain.toolsession.dto.IntrospectRequest;
import com.dbdbdeep.domain.toolsession.dto.IntrospectResponse;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreateRequest;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreatedResponse;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionView;
import com.dbdbdeep.domain.toolsession.service.ToolSessionService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * MCP 도구 세션 내부 API. 경로가 /api 밖이라 Ingress로 나가지 않고, X-Service-Key가 필요하다(ToolSessionConfig).
 * <ul>
 *   <li>introspect: MCP 도구 서버 전용(tool-session.service-key)</li>
 *   <li>발급·조회·종료: 세션은 백엔드 파이프라인이 ToolSessionService로 직접 발급·종료한다. 에이전트와 MCP는 발급 주체가 아니다.
 *       이 HTTP 경로는 로컬 확인용이며 tool-session.manage-key가 있을 때만 열린다.</li>
 * </ul>
 */
@Tag(name = "Internal: Tool session", description = "MCP 도구 세션(클러스터 내부 전용). introspect는 MCP 키, 나머지는 로컬 확인용 관리 키")
@RestController
@RequestMapping("/internal/v1/tool-sessions")
public class InternalToolSessionController {

    private final ToolSessionService service;

    public InternalToolSessionController(ToolSessionService service) {
        this.service = service;
    }

    @Operation(summary = "도구 세션 발급(로컬 확인용)", description = "운영에서는 백엔드 파이프라인이 직접 발급한다. 대상 DB는 백엔드가 정한다")
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ToolSessionCreatedResponse create(@Valid @RequestBody ToolSessionCreateRequest request) {
        return service.create(request);
    }

    @Operation(summary = "토큰 확인(MCP 도구 서버 전용)",
            description = "쓸 수 있는 토큰이면 세션 정보와 대상 DB 접속 정보, 아니면 {active: false}")
    @PostMapping("/introspect")
    public IntrospectResponse introspect(@Valid @RequestBody IntrospectRequest request) {
        return service.introspect(request.token());
    }

    @Operation(summary = "도구 세션 상태")
    @GetMapping("/{sessionId}")
    public ToolSessionView get(@PathVariable String sessionId) {
        return service.get(sessionId);
    }

    @Operation(summary = "도구 세션 종료(로컬 확인용)", description = "이미 끝난 세션도 204. MCP 도구 서버는 다음 확인에서 연결을 닫는다")
    @DeleteMapping("/{sessionId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void close(@PathVariable String sessionId) {
        service.close(sessionId);
    }
}
