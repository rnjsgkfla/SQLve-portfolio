package com.dbdbdeep.domain.auth.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** 로그인: 사번과 비밀번호 */
public record LoginRequest(
        @Schema(description = "사번") @NotBlank @Size(max = 20) String employeeNo,
        @Schema(description = "비밀번호") @NotBlank @Size(max = 100) String password) {

    /** 비밀번호가 로그에 찍히지 않게 한다 */
    @Override
    public String toString() {
        return "LoginRequest[employeeNo=" + employeeNo + "]";
    }
}
