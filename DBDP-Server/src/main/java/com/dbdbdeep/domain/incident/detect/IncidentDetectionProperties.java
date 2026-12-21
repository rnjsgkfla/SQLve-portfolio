package com.dbdbdeep.domain.incident.detect;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * 장애 자동 감지(#109) 기준. 값은 12-02 장애 시나리오 실측 뒤 조정한다.
 *
 * @param enabled         끄면 감지하지 않는다
 * @param sustainMinutes  자원·슬로우 쿼리 규칙은 이 시간(분) 동안 이어져야 연다
 * @param cpuRatio        CPU 한도 대비 비율(이상이면 warning)
 * @param cpuCritical     이상이면 critical
 * @param memoryRatio     메모리 한도 대비 비율
 * @param memoryCritical  이상이면 critical
 * @param connectionRatio max_connections 대비 비율
 * @param connectionCritical 이상이면 critical
 * @param lockWaitSeconds 락 대기 세션을 이상으로 보는 대기 시간(critical)
 * @param idleSeconds     방치 트랜잭션 시간(warning, 락을 쥐고 있으면 critical)
 * @param slowCount       1초 이상 실행 중인 쿼리가 이만큼 이상이면 이상(warning)
 * @param quietMinutes    이만큼(분) 연속 이상이 없으면 회복으로 닫는다
 * @param cooldown        자동 진단은 대상별로 이 시간에 한 번(Monitoring 호출 비용 상한)
 * @param startupGrace    서버가 뜬 직후 이 시간 동안은 감지하지 않는다
 */
@ConfigurationProperties("incident.detection")
public record IncidentDetectionProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("3") int sustainMinutes,
        @DefaultValue("0.85") double cpuRatio,
        @DefaultValue("0.95") double cpuCritical,
        @DefaultValue("0.9") double memoryRatio,
        @DefaultValue("0.97") double memoryCritical,
        @DefaultValue("0.8") double connectionRatio,
        @DefaultValue("0.95") double connectionCritical,
        @DefaultValue("30") double lockWaitSeconds,
        @DefaultValue("300") double idleSeconds,
        @DefaultValue("3") int slowCount,
        @DefaultValue("2") int quietMinutes,
        @DefaultValue("30m") Duration cooldown,
        @DefaultValue("3m") Duration startupGrace) {
}
