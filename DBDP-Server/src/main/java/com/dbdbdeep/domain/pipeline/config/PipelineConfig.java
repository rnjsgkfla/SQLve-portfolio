package com.dbdbdeep.domain.pipeline.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** SSE heartbeat 스케줄 사용 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
public class PipelineConfig {
}
