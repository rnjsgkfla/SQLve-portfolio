package com.dbdbdeep.global.config;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import org.springdoc.core.models.GroupedOpenApi;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfig {

    /** 에이전트·MCP가 부르는 경로. /api 아래에 있어도 보고서 입력 조회는 Report Builder용이라 여기로 묶는다. */
    private static final String[] INTERNAL_PATHS = {"/internal/**", "/api/*/*/report-input"};

    @Bean
    public OpenAPI dbdbdeepOpenApi() {
        return new OpenAPI().info(new Info()
                .title("디비디비딥 API")
                .version("v1")
                .description("SQL 실행계획 분석 API"));
    }

    /** 프론트용: 화면에서 부르는 API */
    @Bean
    public GroupedOpenApi frontendApi() {
        return GroupedOpenApi.builder()
                .group("api")
                .displayName("프론트 API (/api)")
                .pathsToMatch("/api/**")
                .pathsToExclude(INTERNAL_PATHS)
                .build();
    }

    /** 내부용: AI 에이전트·MCP 서버가 부르는 API */
    @Bean
    public GroupedOpenApi internalApi() {
        return GroupedOpenApi.builder()
                .group("internal")
                .displayName("내부 API (에이전트·MCP)")
                .pathsToMatch(INTERNAL_PATHS)
                .build();
    }
}
