package com.dbdbdeep.domain.incident.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/** 운영 진단 설정. 진단은 몇 분 걸리므로 분석 실행기와 따로 둔다(대상 DB당 1건이라 작게) */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(MonitoringAgentProperties.class)
public class IncidentConfig {

    public static final String INCIDENT_EXECUTOR = "incidentExecutor";

    @Bean(name = INCIDENT_EXECUTOR, defaultCandidate = false)
    public ThreadPoolTaskExecutor incidentExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setThreadNamePrefix("incident-");
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(2);
        executor.setQueueCapacity(10);
        return executor;
    }
}
