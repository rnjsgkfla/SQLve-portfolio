package com.dbdbdeep.domain.connection.dto;

import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.entity.SslMode;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * 연결 등록·수정 요청. toString에서 비밀번호를 가린다(로그 노출 방지).
 */
@Schema(description = "DB 연결 등록·수정")
public record ConnectionRequest(
        @Schema(description = "연결 이름(중복 불가)")
        @NotBlank(message = "name을 입력하세요.") @Size(max = 50, message = "name은 50자 이내입니다.") String name,

        @Schema(description = "호스트(IP 또는 도메인)")
        @NotBlank(message = "host를 입력하세요.") @Size(max = 255) String host,

        @Schema(description = "포트. 비우면 5432")
        @Min(value = 1, message = "port는 1~65535입니다.") @Max(value = 65535, message = "port는 1~65535입니다.") Integer port,

        @Schema(description = "데이터베이스 이름")
        @NotBlank(message = "database를 입력하세요.") @Size(max = 63) String database,

        @Schema(description = "사용자. 읽기 전용 계정 권장")
        @NotBlank(message = "username을 입력하세요.") @Size(max = 63) String username,

        @Schema(description = "비밀번호. 등록 시 필수, 수정 시 비우면 기존 값 유지. 응답에는 나오지 않음")
        @Size(max = 200) String password,

        @Schema(description = "SSL 모드. 비우면 PREFER")
        SslMode sslMode,

        @Schema(description = "DB 환경. 비우면 PRODUCTION. PRODUCTION이면 실측(EXPLAIN ANALYZE)을 하지 않고 예상 실행계획으로만 진단한다")
        DbEnvironment environment,

        @Schema(description = "메모")
        @Size(max = 200, message = "description은 200자 이내입니다.") String description,

        @Schema(description = "DB 식별자. 같은 물리 DB를 가리키는 연결끼리 같은 값을 넣는다. Rewrite 승인 사례는 같은 DB 식별자에서만 "
                + "다시 쓴다. 비우면 이 연결만의 범위")
        // default와 UUID 모양은 기본 대상·다른 연결의 대상 ID와 겹쳐 엉뚱한 대상과 묶이므로 받지 않는다
        @Pattern(regexp = DB_KEY_PATTERN,
                message = "dbKey는 영문 소문자·숫자로 시작하고 소문자·숫자·.·_·-만 쓸 수 있습니다(63자 이내). "
                        + "default와 UUID 모양 값은 쓸 수 없습니다.") String dbKey
) {

    static final String DB_KEY_PATTERN = "^\\s*$|^(?!default$)"
            + "(?![0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$)[a-z0-9][a-z0-9._-]{0,62}$";


    private static final int DEFAULT_PORT = 5432;

    /** 포트 기본값 적용 */
    public int portOrDefault() {
        return port == null ? DEFAULT_PORT : port;
    }

    /** SSL 기본값 적용 */
    public SslMode sslModeOrDefault() {
        return sslMode == null ? SslMode.PREFER : sslMode;
    }

    /** 환경 기본값 적용. 모르면 운영으로 본다 */
    public DbEnvironment environmentOrDefault() {
        return environment == null ? DbEnvironment.PRODUCTION : environment;
    }

    /** DB 식별자. 비우면 null */
    public String dbKeyOrNull() {
        return dbKey == null || dbKey.isBlank() ? null : dbKey.trim();
    }

    /** 비밀번호를 입력했는지 */
    public boolean hasPassword() {
        return password != null && !password.isEmpty();
    }

    @Override
    public String toString() {
        return "ConnectionRequest[name=" + name + ", host=" + host + ", port=" + port + ", database=" + database
                + ", username=" + username + ", password=" + (hasPassword() ? "****" : "") + ", sslMode=" + sslMode + ", environment=" + environment + ", dbKey=" + dbKey + "]";
    }
}
