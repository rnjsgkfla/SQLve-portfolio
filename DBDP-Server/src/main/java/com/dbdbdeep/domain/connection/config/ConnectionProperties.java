package com.dbdbdeep.domain.connection.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * 등록한 대상 DB 연결 설정.
 *
 * @param masterKey      비밀번호 암호화용 서비스 키(base64, 32byte). 환경변수 DBDP_MASTER_KEY로만 주입. 비어 있으면 연결 등록 기능만 막힌다
 * @param connectTimeout 대상 DB 접속 시간 상한
 * @param poolSize       연결별 풀 크기. 분석 실측과 대시보드 조회가 함께 쓴다(환경변수 CONNECTION_POOL_SIZE)
 * @param lockTimeout    대상 DB 잠금 대기 상한(lock_timeout). 다른 작업(DDL 등)이 테이블을 잠그고 있으면 기다리지 않고 멈춘다.
 *                       0이면 DB 기본값(무제한). 에이전트와 같은 1s
 */
@ConfigurationProperties("connection")
public record ConnectionProperties(
        String masterKey,
        @DefaultValue("5s") Duration connectTimeout,
        @DefaultValue("5") int poolSize,
        @DefaultValue("1s") Duration lockTimeout
) {
}
