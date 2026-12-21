package com.dbdbdeep.domain.schema.controller;

import com.dbdbdeep.domain.schema.dto.SchemaSnapshotResponse;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService;
import com.dbdbdeep.global.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 설정 파일의 기본 대상 DB 스키마·통계. 등록한 연결은 ConnectionSchemaController */
@Tag(name = "Schema", description = "대상 DB 스키마·통계")
@RestController
@RequestMapping("/api/schema")
public class SchemaController {

    private final SchemaSnapshotService service;

    /** 의존성 주입 */
    public SchemaController(SchemaSnapshotService service) {
        this.service = service;
    }

    /** 수집 */
    @Operation(summary = "스키마 수집(기본 대상 DB)",
            description = "대상 DB 카탈로그에서 테이블·컬럼·PK/FK·인덱스·통계를 읽어 새 버전으로 저장하고 요약을 돌려준다. "
                    + "TPC-DS 기준 1초 이내라 동기로 처리. 실패 시 503 SCHEMA_COLLECT_FAILED")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "503", description = "SCHEMA_COLLECT_FAILED", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping("/sync")
    public SchemaSnapshotResponse sync() {
        return service.sync(null);
    }

    /** 최신 요약 */
    @Operation(summary = "최신 스키마 요약(기본 대상 DB)", description = "테이블 목록. 수집한 적이 없으면 404 SCHEMA_NOT_FOUND")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "404", description = "SCHEMA_NOT_FOUND (수집한 적 없음)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping
    public SchemaSnapshotResponse latest() {
        return service.latest(null);
    }

    /** 테이블 상세 */
    @Operation(summary = "테이블 상세(기본 대상 DB)", description = "컬럼(통계 포함), PK·FK·UNIQUE, 인덱스. 없으면 404 TABLE_NOT_FOUND")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "404", description = "SCHEMA_NOT_FOUND · TABLE_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/tables/{name}")
    public TableInfo table(@PathVariable String name,
                           @Parameter(description = "스키마. 비우면 public 우선") @RequestParam(required = false) String schema) {
        return service.table(null, name, schema);
    }
}
