package com.dbdbdeep.domain.toolsession.dto;

import jakarta.validation.constraints.NotBlank;

/** 토큰 확인 요청. 토큰을 경로나 쿼리스트링에 두면 접근 로그에 남으므로 본문으로 받는다 */
public record IntrospectRequest(@NotBlank String token) {
}
