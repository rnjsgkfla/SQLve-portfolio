package com.dbdbdeep.domain.dbservice.controller;

import com.dbdbdeep.domain.dbservice.dto.DbEngine;
import com.dbdbdeep.domain.dbservice.dto.ServiceCreateRequest;
import com.dbdbdeep.domain.dbservice.dto.ServiceListResponse;
import com.dbdbdeep.domain.dbservice.dto.ServiceSummary;
import com.dbdbdeep.domain.dbservice.service.ServiceCatalogService;
import com.dbdbdeep.domain.dbservice.service.ServiceMembershipService;
import com.dbdbdeep.domain.dbservice.service.ServiceRegistrationService;
import com.dbdbdeep.domain.querycatalog.dto.ServiceQueryTreeView;
import com.dbdbdeep.domain.querycatalog.dto.ServiceQueryView;
import com.dbdbdeep.domain.querycatalog.service.ServiceQuerySearch;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.security.Principal;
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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 첫 화면 '서비스 선택'(#183): 서비스(스테이징·운영 연결 한 쌍)를 카드로 보여 주고, 새 서비스를 한 쌍으로 등록한다 */
@Tag(name = "Service", description = "서비스 선택 화면")
@RestController
@RequestMapping("/api/services")
public class ServiceController {

    private final ServiceCatalogService catalog;
    private final ServiceRegistrationService registration;
    private final ServiceQuerySearch queries;
    private final ServiceMembershipService membership;

    public ServiceController(ServiceCatalogService catalog, ServiceRegistrationService registration,
                             ServiceQuerySearch queries, ServiceMembershipService membership) {
        this.membership = membership;
        this.catalog = catalog;
        this.registration = registration;
        this.queries = queries;
    }

    @Operation(summary = "서비스 목록",
            description = "서비스마다 스테이징·운영 연결 상태, 엔진·버전, 테이블 수·크기(분석 연결의 최신 스키마 수집), 개선 필요 쿼리 수(판정 FIX·OPS_ACTION), "
                    + "최근 측정 시각, 내가 최근 사용했는지. counts는 검색어만 적용한 엔진별 개수(상단 필터). 400 INVALID_PARAMETER(engine)")
    @GetMapping
    public ServiceListResponse list(
            @Parameter(description = "엔진 필터. 비우면 전체") @RequestParam(required = false) DbEngine engine,
            @Parameter(description = "이름·DB 이름·설명 검색어") @RequestParam(required = false) String q,
            @Parameter(description = "true면 내 목록에서 뺀 서비스만(되돌리기 화면). 기본 false: 뺀 서비스 제외")
            @RequestParam(defaultValue = "false") boolean hidden,
            Principal principal) {
        return catalog.list(employee(principal), engine, q, hidden);
    }

    @Operation(summary = "서비스 하나")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND")})
    @GetMapping("/{serviceId}")
    public ServiceSummary get(@PathVariable UUID serviceId, Principal principal) {
        return catalog.get(serviceId, employee(principal));
    }

    @Operation(summary = "서비스 쿼리 검색(#196)",
            description = "서비스 쿼리 목록(백엔드가 이름 지은 실행된 쿼리와 가져온 쿼리)을 이름·폴더·문장으로 찾는다. 입력란 자동 완성용. "
                    + "같은 문장은 하나로 묶는다. q가 없으면 최근 실행 순(실행 기록 없는 쿼리는 뒤). 폴더 이름도 걸리므로 q=order면 order 폴더 전체가 나온다. "
                    + "추천 값(parameters)은 비어 있고 고른 뒤 상세 조회로 받는다. "
                    + "화면 가리기가 켜져 있으면 sql 대신 sqlRef로 분석")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "검색 결과(없으면 빈 목록)"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND")})
    @GetMapping("/{serviceId}/queries")
    public List<ServiceQueryView> queries(
            @PathVariable UUID serviceId,
            @Parameter(description = "이름·폴더·SQL 검색어(부분 일치, 대소문자 무시). 비우면 최근 실행 순") @RequestParam(required = false) String q,
            @Parameter(description = "최대 개수(기본 20, 최대 100)") @RequestParam(required = false) Integer limit) {
        return queries.search(serviceId, q, limit);
    }

    @Operation(summary = "쿼리 불러오기 폴더 트리",
            description = "서비스 쿼리 전부를 폴더별로 준다(개수 제한 없음, 폴더 이름순, 폴더 없는 쿼리는 끝의 \"미분류\"). "
                    + "추천 값은 없고, 쿼리를 고르면 id로 상세 조회한다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "폴더 트리(없으면 빈 folders)"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND")})
    @GetMapping("/{serviceId}/queries/tree")
    public ServiceQueryTreeView queryTree(@PathVariable UUID serviceId) {
        return queries.tree(serviceId);
    }

    @Operation(summary = "서비스 쿼리 하나",
            description = "트리·검색에서 고른 쿼리. hasParameters면 $n 자리마다 열·형·추천 값(parameters)을 스테이징 통계로 채운다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "쿼리"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND, SERVICE_QUERY_NOT_FOUND")})
    @GetMapping("/{serviceId}/queries/{queryId}")
    public ServiceQueryView query(
            @PathVariable UUID serviceId,
            @Parameter(description = "쿼리 id(트리·검색 응답의 id)") @PathVariable String queryId) {
        return queries.detail(serviceId, queryId);
    }

    @Operation(summary = "서비스 등록(스테이징·운영 한 쌍)",
            description = "이름·설명과 스테이징·운영 연결을 한 번에 받는다. 두 연결을 모두 접속 테스트하고 둘 다 성공해야 한 트랜잭션으로 저장한다. "
                    + "운영 DB가 아직 없으면 운영 칸에 스테이징과 같은 DB를 넣어도 된다. 연결 하나만 미리 시험하려면 POST /api/connections/test")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "등록 성공. 등록한 서비스 요약"),
            @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED"),
            @ApiResponse(responseCode = "409", description = "SERVICE_NAME_DUPLICATE"),
            @ApiResponse(responseCode = "422", description = "SERVICE_CONNECTION_TEST_FAILED (어느 연결이 실패했는지 message에)"),
            @ApiResponse(responseCode = "503", description = "MASTER_KEY_MISSING")})
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ServiceSummary create(@Valid @RequestBody ServiceCreateRequest request, Principal principal) {
        return catalog.get(registration.register(request), employee(principal));
    }

    @Operation(summary = "연결 끊기(스테이징·운영 한 쌍, #225)",
            description = "화면의 '연결 끊기'. 서비스(스테이징·운영 한 쌍)를 로그인한 직원의 목록에서 함께 뺀다. "
                    + "데이터를 지우지 않으며 DELETE /{serviceId}/membership과 같다. 다른 직원에게는 계속 보이고, 되돌리기는 PUT /{serviceId}/membership")
    @ApiResponses({
            @ApiResponse(responseCode = "204", description = "뺌"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND")})
    @DeleteMapping("/{serviceId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void disconnect(@PathVariable UUID serviceId, Principal principal) {
        membership.hide(serviceId, employee(principal));
    }

    @Operation(summary = "내 목록에서 빼기(#206)",
            description = "로그인한 직원의 서비스 목록에서만 뺀다. 서비스·연결·스키마·수집 이력·분석 이력은 그대로 남고 다른 직원에게는 계속 보인다. "
                    + "이미 뺐으면 그대로 204. 되돌리기는 PUT, 뺀 서비스 목록은 GET /api/services?hidden=true")
    @ApiResponses({
            @ApiResponse(responseCode = "204", description = "뺌"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND")})
    @DeleteMapping("/{serviceId}/membership")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void hide(@PathVariable UUID serviceId, Principal principal) {
        membership.hide(serviceId, employee(principal));
    }

    @Operation(summary = "내 목록에 되돌리기(#206)")
    @ApiResponses({
            @ApiResponse(responseCode = "204", description = "되돌림"),
            @ApiResponse(responseCode = "404", description = "SERVICE_NOT_FOUND")})
    @PutMapping("/{serviceId}/membership")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void restore(@PathVariable UUID serviceId, Principal principal) {
        membership.restore(serviceId, employee(principal));
    }

    private static String employee(Principal principal) {
        return principal == null ? null : principal.getName();
    }
}
