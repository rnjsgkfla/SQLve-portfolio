package com.dbdbdeep.global.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** MVC 설정. CORS는 로그인 쿠키 때문에 SecurityConfig.corsConfigurationSource에서 한다 */
@Configuration(proxyBeanMethods = false)
public class WebConfig implements WebMvcConfigurer {

    /**
     * Swagger 화면 리소스(swagger-ui webjar). Ingress가 /api만 넘기므로 /api 아래로 연다.
     * 버전 경로는 webjars-locator가 채우므로 springdoc을 올려도 고칠 필요가 없다.
     */
    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/api/swagger-assets/**")
                .addResourceLocations("classpath:/META-INF/resources/webjars/")
                .resourceChain(true);
    }
}
