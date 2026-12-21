package com.dbdbdeep.domain.analysis.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.exception.SqlRefNotFoundException;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 응답에 원문 SQL 대신 내리는 참조 값(#69). 원문은 서버 안에만 둔다.
 *
 * <ul>
 *   <li>{@code s_…}: 대시보드에서 본 실행 중 쿼리. 메모리에 30분 보관(백엔드 1대 기준). 같은 연결·같은 SQL이면 같은 참조를 주고 기한만 늘린다</li>
 *   <li>{@code a_<분석 id>}: 이미 분석한 SQL(ERD·보고서의 "다시 분석"). 앱 DB의 분석 요청에서 읽고, 이 참조로 만든 분석은 항상 가린다.
 *       연결이 지워진 분석(connection_id null)은 기본 대상 DB에서 대신 돌지 않게 404</li>
 * </ul>
 */
@Component
public class SqlRefStore {

    public static final Duration TTL = Duration.ofMinutes(30);
    private static final String LIVE = "s_";
    private static final String ANALYSIS = "a_";
    /** 이보다 많이 쌓이면 발급할 때 만료된 것을 정리한다 */
    private static final int PURGE_AT = 1_000;

    /** 참조가 가리키는 SQL. masked면 이 SQL로 만든 분석은 응답에서 가린다 */
    public record Resolved(String sql, UUID connectionId, boolean masked) {
    }

    private record Entry(String sql, UUID connectionId, Instant expiresAt) {
    }

    private record Key(UUID connectionId, String sql) {
    }

    private final AnalysisRequestRepository analyses;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Entry> byRef = new ConcurrentHashMap<>();
    private final Map<Key, String> byKey = new ConcurrentHashMap<>();

    @Autowired
    public SqlRefStore(AnalysisRequestRepository analyses) {
        this(analyses, Clock.systemUTC());
    }

    SqlRefStore(AnalysisRequestRepository analyses, Clock clock) {
        this.analyses = analyses;
        this.clock = clock;
    }

    /** 이미 분석한 SQL의 참조 */
    public static String forAnalysis(UUID analysisId) {
        return ANALYSIS + analysisId;
    }

    /** 실행 중 쿼리의 참조. 같은 연결·같은 SQL이면 같은 참조를 돌려주고 기한을 30분 뒤로 늘린다 */
    public synchronized String issue(UUID connectionId, String sql) {
        Instant now = clock.instant();
        if (byRef.size() >= PURGE_AT) {
            purge(now);
        }
        Key key = new Key(connectionId, sql);
        String ref = byKey.get(key);
        if (ref == null || !byRef.containsKey(ref)) {
            byte[] bytes = new byte[12];
            random.nextBytes(bytes);
            ref = LIVE + HexFormat.of().formatHex(bytes);
            byKey.put(key, ref);
        }
        byRef.put(ref, new Entry(sql, connectionId, now.plus(TTL)));
        return ref;
    }

    /**
     * 참조를 SQL로 바꾼다. connectionId가 null이면 참조의 연결을 쓰고, 둘 다 있으면 같아야 한다.
     *
     * @throws SqlRefNotFoundException 없거나 만료됐거나 다른 연결의 참조
     */
    public Resolved resolve(String ref, UUID connectionId) {
        if (ref == null) {
            throw new SqlRefNotFoundException();
        }
        Resolved resolved = ref.startsWith(ANALYSIS) ? fromAnalysis(ref.substring(ANALYSIS.length())) : live(ref);
        if (connectionId != null && !Objects.equals(connectionId, resolved.connectionId())) {
            throw new SqlRefNotFoundException();
        }
        return resolved;
    }

    private Resolved live(String ref) {
        Entry e = byRef.get(ref);
        if (e == null) {
            throw new SqlRefNotFoundException();
        }
        if (!e.expiresAt().isAfter(clock.instant())) {
            remove(ref, e);
            throw new SqlRefNotFoundException();
        }
        return new Resolved(e.sql(), e.connectionId(), true);
    }

    private Resolved fromAnalysis(String id) {
        UUID analysisId;
        try {
            analysisId = UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw new SqlRefNotFoundException();
        }
        AnalysisRequest a = analyses.findById(analysisId).orElseThrow(SqlRefNotFoundException::new);
        // 연결이 지워지면 connection_id가 null이 된다. 기본 대상 DB에서 대신 실행하지 않도록 막는다
        if (a.getConnectionId() == null) {
            throw new SqlRefNotFoundException();
        }
        // 참조로 만든 분석은 원래 분석이 직접 입력이었어도 가린다(ERD·보고서는 여러 사람이 본다)
        return new Resolved(a.getSqlText(), a.getConnectionId(), true);
    }

    private synchronized void purge(Instant now) {
        byRef.entrySet().removeIf(e -> {
            boolean expired = !e.getValue().expiresAt().isAfter(now);
            if (expired) {
                byKey.remove(new Key(e.getValue().connectionId(), e.getValue().sql()), e.getKey());
            }
            return expired;
        });
    }

    private synchronized void remove(String ref, Entry e) {
        byRef.remove(ref, e);
        byKey.remove(new Key(e.connectionId(), e.sql()), ref);
    }

    /** 보관 중인 참조 수(테스트용) */
    int size() {
        return byRef.size();
    }
}
