package com.dbdbdeep.domain.auth.dto;

import com.dbdbdeep.domain.auth.entity.Employee;
import io.swagger.v3.oas.annotations.media.Schema;

/** 로그인한 직원 */
public record MeResponse(
        String employeeNo,
        String name,
        @Schema(description = "DBA · DEVELOPER") String role,
        @Schema(description = "프로필 사진 URL. 없으면 null", nullable = true) String profileImageUrl,
        @Schema(description = "알림 메일 주소. 없으면 null", nullable = true) String email) {

    public static MeResponse from(Employee e) {
        return new MeResponse(e.getEmployeeNo(), e.getName(), e.getRole().name(), e.getProfileImageUrl(), e.getEmail());
    }
}
