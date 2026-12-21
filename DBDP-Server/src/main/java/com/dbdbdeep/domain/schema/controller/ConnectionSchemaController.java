package com.dbdbdeep.domain.schema.controller;

import com.dbdbdeep.domain.schema.dto.SchemaSnapshotResponse;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService;
import com.dbdbdeep.global.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 등록한 연결별 스키마·통계 수집과 조회. 버전은 연결마다 1부터 */
@Tag(name = "Schema", description = "대상 DB 스키마·통계")
@RestController
@RequestMapping("/api/connections/{connectionId}/schema")
public class ConnectionSchemaController {

    private final SchemaSnapshotService service;

    /** 의존성 주입 */
    public ConnectionSchemaController(SchemaSnapshotService service) {
        this.service = service;
    }

    /** 수집 */
    @Operation(summary = "스키마 수집(등록한 연결)", description = "404 CONNECTION_NOT_FOUND, 503 SCHEMA_COLLECT_FAILED·MASTER_KEY_MISSING")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "SCHEMA_COLLECT_FAILED · MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping("/sync")
    public SchemaSnapshotResponse sync(@PathVariable UUID connectionId) {
        return service.sync(connectionId);
    }

    /** 최신 요약 */
    @Operation(summary = "최신 스키마 요약(등록한 연결)", description = "404 CONNECTION_NOT_FOUND·SCHEMA_NOT_FOUND")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · SCHEMA_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping
    public SchemaSnapshotResponse latest(@PathVariable UUID connectionId) {
        return service.latest(connectionId);
    }

    /** 테이블 상세 */
    @Operation(summary = "테이블 상세(등록한 연결)", description = "404 CONNECTION_NOT_FOUND·SCHEMA_NOT_FOUND·TABLE_NOT_FOUND")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · SCHEMA_NOT_FOUND · TABLE_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/tables/{name}")
    public TableInfo table(@PathVariable UUID connectionId, @PathVariable String name,
                           @Parameter(description = "스키마. 비우면 public 우선") @RequestParam(required = false) String schema) {
        return service.table(connectionId, name, schema);
    }
}
