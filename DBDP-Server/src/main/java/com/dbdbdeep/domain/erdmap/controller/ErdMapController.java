package com.dbdbdeep.domain.erdmap.controller;

import com.dbdbdeep.domain.erdmap.dto.ErdMap;
import com.dbdbdeep.domain.erdmap.service.ErdMapService;
import com.dbdbdeep.global.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** ERD 병목 맵. databaseId는 서비스 id(스테이징 연결을 씀, #183) 또는 등록한 연결의 id다 */
@Tag(name = "ErdMap", description = "ERD 병목 맵(등록한 연결별)")
@RestController
public class ErdMapController {

    private final ErdMapService service;
    private final com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver serviceConnections;

    private final com.dbdbdeep.domain.history.service.TableInsightService insights;

    public ErdMapController(ErdMapService service,
                            com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver serviceConnections,
                            com.dbdbdeep.domain.history.service.TableInsightService insights) {
        this.insights = insights;
        this.service = service;
        this.serviceConnections = serviceConnections;
    }

    @Operation(summary = "ERD 병목 맵", description = "이 연결에서 실측한 서로 다른 SQL(마지막 실측)의 실행계획을 테이블·조인 단위로 모은다. 분석이 끝날 때만 값이 바뀐다")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · ERD_MAP_NOT_FOUND(실측한 분석 없음)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "TARGET_DB_UNAVAILABLE · MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/api/databases/{databaseId}/erd-map")
    public ErdMap erdMap(@PathVariable UUID databaseId) {
        // 분석 실행계획으로 만드는 화면이라 서비스 id면 스테이징 연결(#183)
        return service.build(serviceConnections.forAnalysis(databaseId));
    }

    @Operation(summary = "선택 테이블 지표(#231)",
            description = "ERD 병목맵 오른쪽 위 카드. 서비스 운영 연결의 최근 24시간 표본으로 DB 부하 비중, 풀스캔 비율(1시간 점), 잠금 대기, "
                    + "dead tuple과 배지를 준다. databaseId는 서비스 id 또는 그 서비스의 연결 id. table은 schema.table 또는 table(public). "
                    + "표본이 없으면 값이 null이고 200")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/api/databases/{databaseId}/erd-map/tables/{table}/insights")
    public com.dbdbdeep.domain.erdmap.dto.TableInsights tableInsights(@PathVariable UUID databaseId, @PathVariable String table) {
        return insights.insights(databaseId, table);
    }
}
