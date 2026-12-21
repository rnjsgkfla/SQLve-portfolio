package com.dbdbdeep.domain.dbservice.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** 서비스 등록(#183): 이름·설명과 스테이징·운영 연결 한 쌍. 운영 DB가 아직 없으면 스테이징과 같은 DB를 넣어도 된다 */
@Schema(description = "서비스 등록. 1단계 스테이징, 2단계 운영")
public record ServiceCreateRequest(
        @Schema(description = "서비스 이름(중복 불가). 연결 이름은 '이름 (스테이징)'·'이름 (운영)'으로 만든다")
        @NotBlank(message = "name을 입력하세요.") @Size(max = 40, message = "name은 40자 이내입니다.") String name,

        @Schema(description = "설명")
        @Size(max = 200, message = "description은 200자 이내입니다.") String description,

        @Schema(description = "스테이징 연결. SQL 분석·재작성 실측에 쓴다")
        @NotNull(message = "staging을 입력하세요.") @Valid ServiceConnectionInput staging,

        @Schema(description = "운영 연결. 모니터링에 쓴다. 운영 DB가 아직 없으면 스테이징과 같은 값도 허용")
        @NotNull(message = "production을 입력하세요.") @Valid ServiceConnectionInput production
) {
}
