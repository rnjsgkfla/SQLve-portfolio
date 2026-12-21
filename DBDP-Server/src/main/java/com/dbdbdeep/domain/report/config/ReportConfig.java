package com.dbdbdeep.domain.report.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/** report 도메인 설정 등록 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({ReportProperties.class, RewriteProperties.class})
public class ReportConfig {
}
