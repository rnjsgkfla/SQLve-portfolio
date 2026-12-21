package com.dbdbdeep.domain.plan.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** plan 도메인 설정 등록 */
@Configuration
@EnableConfigurationProperties(PlanWarningProperties.class)
public class PlanConfig {
}
