package com.dbdbdeep.domain.dbservice.dto;

import com.dbdbdeep.domain.connection.entity.SslMode;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** 서비스 등록의 스테이징·운영 연결 하나. 역할은 어느 칸에 넣었는지로 정해서 환경 선택이 없다 */
@Schema(description = "서비스의 연결 하나(스테이징 또는 운영)")
public record ServiceConnectionInput(
        @Schema(description = "호스트(IP 또는 도메인)")
        @NotBlank(message = "host를 입력하세요.") @Size(max = 255) String host,

        @Schema(description = "포트. 비우면 5432")
        @Min(value = 1, message = "port는 1~65535입니다.") @Max(value = 65535, message = "port는 1~65535입니다.") Integer port,

        @Schema(description = "데이터베이스 이름")
        @NotBlank(message = "database를 입력하세요.") @Size(max = 63) String database,

        @Schema(description = "사용자. 읽기 전용 계정 권장")
        @NotBlank(message = "username을 입력하세요.") @Size(max = 63) String username,

        @Schema(description = "비밀번호(필수). 응답에는 나오지 않음")
        @NotBlank(message = "password를 입력하세요.") @Size(max = 200) String password,

        @Schema(description = "SSL 모드. 비우면 PREFER") SslMode sslMode,

        @Schema(description = "DB 식별자(선택). 6절 dbKey와 같음")
        @Pattern(regexp = "^\\s*$|^(?!default$)(?![0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$)[a-z0-9][a-z0-9._-]{0,62}$",
                message = "dbKey는 영문 소문자·숫자로 시작하고 소문자·숫자·.·_·-만 쓸 수 있습니다(63자 이내). "
                        + "default와 UUID 모양 값은 쓸 수 없습니다.") String dbKey
) {

    public int portOrDefault() {
        return port == null ? 5432 : port;
    }

    public SslMode sslModeOrDefault() {
        return sslMode == null ? SslMode.PREFER : sslMode;
    }

    public String dbKeyOrNull() {
        return dbKey == null || dbKey.isBlank() ? null : dbKey.trim();
    }

    @Override
    public String toString() {
        return "ServiceConnectionInput[host=" + host + ", port=" + port + ", database=" + database + ", username="
                + username + ", password=****, sslMode=" + sslMode + ", dbKey=" + dbKey + "]";
    }
}
