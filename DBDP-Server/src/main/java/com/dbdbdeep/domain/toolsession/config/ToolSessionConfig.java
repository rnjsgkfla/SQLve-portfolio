package com.dbdbdeep.domain.toolsession.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** toolsession 도메인 설정 등록과 내부 API 인증 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(ToolSessionProperties.class)
public class ToolSessionConfig implements WebMvcConfigurer {

    static final String INTROSPECT_PATH = "/internal/v1/tool-sessions/introspect";
    /** 이력 조회(#159). MCP 도구 서버가 세션 토큰으로 부른다 */
    static final String HISTORY_PATH = "/internal/v1/tool-sessions/history/**";

    private final ToolSessionProperties properties;

    public ToolSessionConfig(ToolSessionProperties properties) {
        this.properties = properties;
    }

    /**
     * MCP 도구 서버의 키(service-key)는 introspect에만 쓴다. 세션 발급·조회·종료는 백엔드가 직접 하므로
     * MCP 키로는 열지 않는다(MCP나 에이전트가 세션을 스스로 만들 수 없게). 이 경로는 manage-key가 있을 때만(로컬 확인용) 열린다.
     * 이력 조회(#159)도 MCP 키로 연다. 범위는 본문의 세션 토큰이 정한다.
     */
    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new ServiceKeyInterceptor(properties.serviceKey(), "tool-session.service-key"))
                .addPathPatterns(INTROSPECT_PATH, HISTORY_PATH);
        registry.addInterceptor(new ServiceKeyInterceptor(properties.manageKey(), "tool-session.manage-key"))
                .addPathPatterns("/internal/**")
                // Rewrite 에이전트용 경로는 자기 키로 연다(RewriteKnowledgeConfig)
                .excludePathPatterns(INTROSPECT_PATH, HISTORY_PATH, "/internal/rewrite/**");
    }
}
