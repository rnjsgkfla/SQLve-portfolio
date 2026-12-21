package com.dbdbdeep.domain.ai.config;

import com.dbdbdeep.domain.ai.dto.ServiceProfile;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** ai 도메인 설정 등록 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(AiProperties.class)
public class AiConfig {

    /** application.yml의 판정 기준 기본값 */
    @Bean
    public ServiceProfile defaultServiceProfile(AiProperties properties) {
        return new ServiceProfile(properties.serviceProfile().slaMs());
    }
}
