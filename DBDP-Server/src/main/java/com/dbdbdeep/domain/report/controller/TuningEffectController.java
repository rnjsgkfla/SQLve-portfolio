package com.dbdbdeep.domain.report.controller;

import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.report.dto.TuningEffectResponse;
import com.dbdbdeep.domain.report.service.TuningEffectService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "Report", description = "AI 에이전트 결과로 만든 공통 보고서(Report Builder v1.1)")
@RestController
@RequiredArgsConstructor
public class TuningEffectController {

    private final TuningEffectService service;

    @Operation(summary = "튜닝 효과 누적(#177)",
            description = "기간 안에 DBA가 승인한 재작성 보고서의 원본·후보 1회 실행 시간 비교. 요약, 날짜별 추이(누적 포함), 목록. "
                    + "로그인한 직원 누구나 조회")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER (날짜 형식, from > to, 366일 초과)")})
    @GetMapping("/api/tuning-effects")
    public TuningEffectResponse effects(
            @Parameter(description = "시작일 yyyy-MM-dd(서울). 비우면 to의 29일 전") @RequestParam(required = false) String from,
            @Parameter(description = "끝일 yyyy-MM-dd(서울, 포함). 비우면 오늘") @RequestParam(required = false) String to) {
        return service.effects(date("from", from), date("to", to));
    }

    private static LocalDate date(String name, String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(value.strip());
        } catch (DateTimeParseException e) {
            throw new InvalidParameterException(name + "는 yyyy-MM-dd 형식입니다.");
        }
    }
}
