package com.dbdbdeep.domain.toolsession.entity;

import com.dbdbdeep.domain.toolsession.dto.CheckSpec;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 도구 세션 1개(메모리에만 둔다). 토큰 원문은 들고 있지 않고 SHA-256만 둔다.
 * 앱이 다시 뜨면 세션은 사라지고, 진행 중이던 분석도 StaleAnalysisCleaner가 실패로 정리하므로 둘이 어긋나지 않는다.
 */
public final class ToolSession {

    private final String id;
    private final String tokenHash;
    private final ToolSessionPurpose purpose;
    private final CheckSpec check;
    private final List<String> tools;
    private final String targetId;
    private final UUID analysisId;
    private final Instant createdAt;
    private final Instant expiresAt;
    private final int maxCalls;
    /** 발급할 때 같은 대상에 자동 장애가 열려 있어 실측(EXPLAIN ANALYZE)을 끈 세션(#148). 세션 동안 바뀌지 않는다 */
    private final boolean measureBlocked;
    private volatile Instant closedAt;
    /**
     * 이 세션의 이력 조회 결과(점검 SQL·테이블 기준)에 나온 queryId(#164). 이 queryId만 쿼리 기준 이력을 볼 수 있다.
     * 세션과 함께 메모리에만 있고 세션이 끝나면 같이 사라진다
     */
    private final Set<Long> shownQueryIds = ConcurrentHashMap.newKeySet();

    public ToolSession(String id, String tokenHash, ToolSessionPurpose purpose, CheckSpec check, List<String> tools,
                       String targetId, UUID analysisId, Instant createdAt, Instant expiresAt, int maxCalls) {
        this(id, tokenHash, purpose, check, tools, targetId, analysisId, createdAt, expiresAt, maxCalls, false);
    }

    public ToolSession(String id, String tokenHash, ToolSessionPurpose purpose, CheckSpec check, List<String> tools,
                       String targetId, UUID analysisId, Instant createdAt, Instant expiresAt, int maxCalls,
                       boolean measureBlocked) {
        this.measureBlocked = measureBlocked;
        this.id = id;
        this.tokenHash = tokenHash;
        this.purpose = purpose;
        this.check = check;
        this.tools = tools == null ? null : List.copyOf(tools);
        this.targetId = targetId;
        this.analysisId = analysisId;
        this.createdAt = createdAt;
        this.expiresAt = expiresAt;
        this.maxCalls = maxCalls;
    }

    /** 이력 결과에 나온 queryId를 기억한다(null은 건너뜀) */
    public void rememberShown(Collection<Long> queryIds) {
        queryIds.stream().filter(Objects::nonNull).forEach(shownQueryIds::add);
    }

    /** 이 세션의 이력 결과에 나온 queryId인지 */
    public boolean wasShown(long queryId) {
        return shownQueryIds.contains(queryId);
    }

    public boolean isMeasureBlocked() {
        return measureBlocked;
    }

    /** 끝나지도 만료되지도 않았으면 true */
    public boolean isActive(Instant now) {
        return closedAt == null && now.isBefore(expiresAt);
    }

    /** active | expired | closed */
    public String state(Instant now) {
        if (closedAt != null) {
            return "closed";
        }
        return now.isBefore(expiresAt) ? "active" : "expired";
    }

    /** 세션 종료(분석 완료·취소) */
    public void close(Instant now) {
        if (closedAt == null) {
            closedAt = now;
        }
    }

    public String getId() {
        return id;
    }

    public String getTokenHash() {
        return tokenHash;
    }

    public ToolSessionPurpose getPurpose() {
        return purpose;
    }

    public CheckSpec getCheck() {
        return check;
    }

    public List<String> getTools() {
        return tools;
    }

    public String getTargetId() {
        return targetId;
    }

    public UUID getAnalysisId() {
        return analysisId;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }

    public int getMaxCalls() {
        return maxCalls;
    }

    public Instant getClosedAt() {
        return closedAt;
    }
}
