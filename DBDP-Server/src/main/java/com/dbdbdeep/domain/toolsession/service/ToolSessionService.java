package com.dbdbdeep.domain.toolsession.service;

import com.dbdbdeep.domain.incident.service.OpenIncidentGuard;
import com.dbdbdeep.domain.toolsession.config.ToolSessionProperties;
import com.dbdbdeep.domain.toolsession.dto.IntrospectResponse;
import com.dbdbdeep.domain.toolsession.dto.TargetConnection;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreateRequest;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreatedResponse;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionView;
import com.dbdbdeep.domain.toolsession.entity.ToolSession;
import com.dbdbdeep.domain.toolsession.entity.ToolSessionPurpose;
import com.dbdbdeep.domain.toolsession.exception.InvalidToolSessionException;
import com.dbdbdeep.domain.toolsession.exception.ToolSessionNotFoundException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * MCP 도구 세션 발급·확인·종료.
 *
 * <p><b>제약:</b> 세션을 이 인스턴스의 메모리에만 둔다. 백엔드가 replicas 1일 때만 맞다. 2개 이상으로 늘리면
 * introspect가 발급하지 않은 파드로 가 inactive를 받으므로 세션 저장소를 DB나 Redis로 옮겨야 한다.
 * 백엔드를 다시 시작하면 진행 중이던 세션도 모두 inactive가 된다(진행 중 분석은 StaleAnalysisCleaner가 실패로 정리).
 *
 * <p>대상 DB 접속 정보는 백엔드가 가진다. 에이전트는 토큰만 받고, MCP 도구 서버는 토큰을 introspect로 확인할 때
 * 그 세션의 접속 정보를 받아 세션 동안만 메모리에 둔다. 토큰 하나는 대상 DB 하나에 묶인다.
 */
@Slf4j
@Service
public class ToolSessionService {

    /** 끝난 세션을 introspect에 "inactive"로 답하려고 잠시 남겨 두는 시간 */
    private static final Duration RETAIN_AFTER_END = Duration.ofHours(1);

    private final ToolSessionProperties properties;
    private final TargetConnectionResolver targets;
    private final Clock clock;
    /** 같은 대상에 자동 장애가 열려 있으면 query_check·rewrite 세션의 실측을 끈다(#148). 테스트에서는 null */
    private final OpenIncidentGuard openIncidents;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, ToolSession> byId = new ConcurrentHashMap<>();
    private final Map<String, String> idByTokenHash = new ConcurrentHashMap<>();

    @Autowired
    public ToolSessionService(ToolSessionProperties properties, TargetConnectionResolver targets,
                              OpenIncidentGuard openIncidents) {
        this(properties, targets, Clock.systemUTC(), openIncidents);
    }

    /** 시각 고정용 (테스트) */
    ToolSessionService(ToolSessionProperties properties, TargetConnectionResolver targets, Clock clock) {
        this(properties, targets, clock, null);
    }

    ToolSessionService(ToolSessionProperties properties, TargetConnectionResolver targets, Clock clock,
                       OpenIncidentGuard openIncidents) {
        this.openIncidents = openIncidents;
        this.properties = properties;
        this.targets = targets;
        this.clock = clock;
    }

    /** 세션 발급. 토큰 원문은 이 응답에서만 나간다 */
    public ToolSessionCreatedResponse create(ToolSessionCreateRequest request) {
        if (request.purpose() != ToolSessionPurpose.INCIDENT && request.check() == null) {
            throw new InvalidToolSessionException(request.purpose().value() + " 세션에는 check(sql, parameters)가 필요합니다.");
        }
        if (request.purpose() == ToolSessionPurpose.INCIDENT && request.check() != null) {
            throw new InvalidToolSessionException("check는 query_check·rewrite 세션에만 넣습니다.");
        }
        Duration ttl = request.ttlSeconds() == null ? properties.defaultTtl() : Duration.ofSeconds(request.ttlSeconds());
        if (ttl.compareTo(properties.maxTtl()) > 0) {
            throw new InvalidToolSessionException("ttlSeconds는 최대 " + properties.maxTtl().toSeconds() + "초입니다.");
        }
        int maxCalls = request.maxCalls() == null ? properties.defaultMaxCalls() : request.maxCalls();
        if (maxCalls > properties.maxMaxCalls()) {
            throw new InvalidToolSessionException("maxCalls는 최대 " + properties.maxMaxCalls() + "입니다.");
        }
        sweep();
        Instant now = clock.instant();
        String token = newToken();
        String targetId = request.connectionId() != null ? request.connectionId().toString()
                : targets.targetIdFor(request.analysisId());
        TargetConnection target = targets.resolve(targetId);
        // 장애 진단(incident) 세션은 그대로 두고, 분석의 실측·Rewrite 결과 비교만 막는다
        boolean measureBlocked = request.purpose() != ToolSessionPurpose.INCIDENT && target.allowExplainAnalyze()
                && openIncidents != null && openIncidents.openFor(targetId, target.host(), target.port());
        ToolSession session = new ToolSession("ts_" + UUID.randomUUID().toString().replace("-", ""), hash(token),
                request.purpose(), request.check(), request.tools(), targetId, request.analysisId(), now,
                now.plus(ttl), maxCalls, measureBlocked);
        byId.put(session.getId(), session);
        idByTokenHash.put(session.getTokenHash(), session.getId());
        log.info("도구 세션 발급: id={}, purpose={}, target={}, analysisId={}{}", session.getId(),
                request.purpose().value(), targetId, request.analysisId(), measureBlocked ? ", 장애 중이라 실측 끔" : "");
        return new ToolSessionCreatedResponse(session.getId(), token, properties.mcpUrl(), session.getExpiresAt(),
                request.purpose().value(), session.getTools(), maxCalls,
                new ToolSessionCreatedResponse.Target(target.targetId(), target.environment(),
                        target.allowExplainAnalyze() && !measureBlocked));
    }

    /** MCP 도구 서버의 토큰 확인. 쓸 수 있으면 접속 정보까지 준다 */
    public IntrospectResponse introspect(String token) {
        String id = idByTokenHash.get(hash(token));
        ToolSession session = id == null ? null : byId.get(id);
        if (session == null || !session.isActive(clock.instant())) {
            return IntrospectResponse.inactive();
        }
        TargetConnection target;
        try {
            target = targets.resolve(session.getTargetId());
        } catch (RuntimeException e) {
            // 세션 발급 뒤 연결이 삭제됐거나 마스터 키가 빠졌으면 더는 쓸 수 없는 세션이다
            log.warn("도구 세션 대상을 찾지 못해 비활성으로 응답: id={}, target={}", session.getId(), session.getTargetId());
            return IntrospectResponse.inactive();
        }
        if (session.isMeasureBlocked()) {
            target = target.withoutExplainAnalyze();
        }
        return new IntrospectResponse(true, session.getId(), session.getPurpose().value(), session.getTools(),
                session.getExpiresAt(), session.getMaxCalls(), session.getCheck(), target);
    }

    /** 토큰의 세션이 살아 있으면(끝나지도 만료되지도 않음) 그 세션. 이력 조회(#159)가 범위를 정하는 데 쓴다 */
    public java.util.Optional<ToolSession> active(String token) {
        if (token == null || token.isBlank()) {
            return java.util.Optional.empty();
        }
        String id = idByTokenHash.get(hash(token));
        ToolSession session = id == null ? null : byId.get(id);
        return session != null && session.isActive(clock.instant()) ? java.util.Optional.of(session) : java.util.Optional.empty();
    }

    /** 세션 상태 */
    public ToolSessionView get(String sessionId) {
        ToolSession session = byId.get(sessionId);
        if (session == null) {
            throw new ToolSessionNotFoundException();
        }
        return new ToolSessionView(session.getId(), session.getPurpose().value(), session.getTargetId(),
                session.getAnalysisId(), session.getCreatedAt(), session.getExpiresAt(), session.getMaxCalls(),
                session.state(clock.instant()));
    }

    /**
     * 세션 종료. MCP 도구 서버는 다음 introspect에서 inactive를 받고 대상 DB 연결을 닫는다.
     * 분석 완료와 취소 양쪽에서 부를 수 있으므로 이미 끝났거나 만료된 세션도 그대로 성공으로 본다. 모르는 ID만 404.
     */
    public void close(String sessionId) {
        ToolSession session = byId.get(sessionId);
        if (session == null) {
            throw new ToolSessionNotFoundException();
        }
        if (session.getClosedAt() != null) {
            return;
        }
        session.close(clock.instant());
        log.info("도구 세션 종료: id={}", sessionId);
    }

    /** 끝난 지 오래된 세션을 지운다 */
    void sweep() {
        Instant cutoff = clock.instant().minus(RETAIN_AFTER_END);
        byId.values().removeIf(s -> {
            Instant ended = s.getClosedAt() != null ? s.getClosedAt() : s.getExpiresAt();
            boolean old = ended.isBefore(cutoff);
            if (old) {
                idByTokenHash.remove(s.getTokenHash());
            }
            return old;
        });
    }

    private String newToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String hash(String token) {
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(sha.digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
