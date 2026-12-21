package com.dbdbdeep.domain.rewrite.config;

import com.dbdbdeep.domain.toolsession.config.ServiceKeyInterceptor;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * /internal/rewrite/**는 Rewrite 에이전트 전용이다. Ingress는 /api만 넘기므로 클러스터 밖에서 닿지 않고,
 * Rewrite가 보내는 X-API-Key(REWRITE_SERVICE_KEY)가 맞을 때만 연다.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(RewriteKnowledgeProperties.class)
public class RewriteKnowledgeConfig implements WebMvcConfigurer {

    public static final String PATH = "/internal/rewrite/**";
    static final String HEADER = "X-API-Key";

    private final RewriteKnowledgeProperties properties;

    public RewriteKnowledgeConfig(RewriteKnowledgeProperties properties) {
        this.properties = properties;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new ServiceKeyInterceptor(properties.serviceKey(), "rewrite-knowledge.service-key", HEADER))
                .addPathPatterns(PATH);
    }
}
