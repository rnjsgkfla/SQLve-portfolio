package com.dbdbdeep.domain.connection.controller;

import com.dbdbdeep.domain.connection.dto.ConnectionRequest;
import com.dbdbdeep.domain.connection.dto.ConnectionResponse;
import com.dbdbdeep.domain.connection.dto.ConnectionTestResponse;
import com.dbdbdeep.domain.connection.service.ConnectionService;
import com.dbdbdeep.global.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 대상 DB 연결 등록·조회·수정·삭제 */
@Tag(name = "Connection", description = "대상 DB 연결")
@RestController
@RequestMapping("/api/connections")
public class ConnectionController {

    private final ConnectionService service;

    /** 의존성 주입 */
    private final com.dbdbdeep.domain.dbservice.service.ServiceMembershipService membership;

    public ConnectionController(ConnectionService service,
                                com.dbdbdeep.domain.dbservice.service.ServiceMembershipService membership) {
        this.membership = membership;
        this.service = service;
    }

    /** 등록 */
    @Operation(summary = "연결 등록", description = "비밀번호는 암호화해 저장하고 응답에 내보내지 않는다. "
            + "400 VALIDATION_FAILED·INVALID_PARAMETER(비밀번호 없음), 409 CONNECTION_NAME_DUPLICATE, 503 MASTER_KEY_MISSING")
    @ApiResponse(responseCode = "201", description = "등록됨")
    @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "409", description = "CONNECTION_NAME_DUPLICATE", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ConnectionResponse create(@Valid @RequestBody ConnectionRequest request) {
        return service.create(request);
    }

    /** 저장 전 테스트 */
    @Operation(summary = "접속 테스트(저장 전)", description = "입력값으로 접속만 해 본다. 저장하지 않는다. "
            + "실패해도 200이며 success=false와 errorCode로 구분. readOnly=false면 쓰기 권한 경고를 보여준다")
    @ApiResponse(responseCode = "200", description = "테스트 결과(실패해도 200, success=false와 errorCode)")
    @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping("/test")
    public ConnectionTestResponse testUnsaved(@Valid @RequestBody ConnectionRequest request) {
        return service.testUnsaved(request);
    }

    /** 저장된 연결 테스트 */
    @Operation(summary = "접속 테스트(저장된 연결)", description = "결과를 연결의 status·serverVersion·lastTestedAt에 기록한다. "
            + "404 CONNECTION_NOT_FOUND, 503 MASTER_KEY_MISSING")
    @ApiResponse(responseCode = "200", description = "테스트 결과(실패해도 200, success=false와 errorCode)")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping("/{id}/test")
    public ConnectionTestResponse testSaved(@PathVariable UUID id) {
        return service.testSaved(id);
    }

    /** 목록 */
    @Operation(summary = "연결 목록", description = "이름 순")
    @ApiResponse(responseCode = "200", description = "성공")
    @GetMapping
    public List<ConnectionResponse> list() {
        return service.list();
    }

    /** 1개 */
    @Operation(summary = "연결 상세", description = "없으면 404 CONNECTION_NOT_FOUND")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/{id}")
    public ConnectionResponse get(@PathVariable UUID id) {
        return service.get(id);
    }

    /** 수정 */
    @Operation(summary = "연결 수정", description = "password를 비우면 기존 비밀번호 유지. 접속 정보가 바뀌면 status는 UNKNOWN")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED · INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "409", description = "CONNECTION_NAME_DUPLICATE", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PutMapping("/{id}")
    public ConnectionResponse update(@PathVariable UUID id, @Valid @RequestBody ConnectionRequest request) {
        return service.update(id, request);
    }

    /** 삭제 */
    @Operation(summary = "연결 삭제",
            description = "스테이징·운영 한 쌍인 서비스의 연결이면 지우지 않고, 그 서비스를 내 목록에서 한 쌍으로 함께 뺀다(DELETE /api/services/{serviceId}와 같음, #225). "
                    + "연결이 하나뿐인 예전 방식 서비스는 연결과 서비스를 지우고, 분석 이력은 남기며 연결 id만 비운다")
    @ApiResponse(responseCode = "204", description = "삭제됨 또는 한 쌍을 내 목록에서 뺌")
    @ApiResponse(responseCode = "409", description = "CONNECTION_IN_USE(예전 방식 서비스에 진행 중인 분석 또는 해결되지 않은 장애)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID id, java.security.Principal principal) {
        UUID pairService = service.delete(id);
        if (pairService != null) {
            membership.hide(pairService, principal == null ? null : principal.getName());
        }
    }
}
