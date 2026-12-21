package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.dashboard.service.QueryCounterReader;
import com.dbdbdeep.domain.targetdb.service.SqlFingerprint;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * 1분 수집에서 관심 쿼리 id를 정한다(#126 리뷰). 분석할 때 넣은 id(상수로 실행한 queryid) 말고도, 그 분에 실행된 쿼리 중
 * pg_stat_statements 문장 지문이 관심 쿼리와 같은 것(바인드 실행, 바인드 형이 다른 실행)을 찾아 관심 목록에 더한다.
 *
 * <p>문장은 queryid마다 한 번만 읽고 지문을 메모리에 둔다(queryid → 문장은 바뀌지 않는다). 관심 쿼리가 없는 연결은 읽지 않는다.
 */
@Component
public class WatchedQueryMatcher {

    /** 한 번에 문장을 읽는 queryid 상한. 처음 켠 직후에도 수집이 오래 걸리지 않게 한다. 남은 것은 다음 분에 읽는다 */
    static final int TEXTS_PER_RUN = 500;
    /** 지문 하나에 붙이는 queryid 상한(바인드 형 조합이 많아도 무한히 늘지 않게) */
    static final int IDS_PER_FINGERPRINT = 10;
    /** 연결당 기억하는 지문 수. 넘으면 비우고 다시 읽는다 */
    static final int CACHE_LIMIT = 20_000;
    /** 문장을 못 읽은 queryid(그 사이 pg_stat_statements에서 빠짐). 다시 읽지 않는다 */
    private static final String UNKNOWN = "";

    private final QueryCounterReader reader;
    private final WatchedQueryStore store;
    private final Map<UUID, Map<Long, String>> known = new ConcurrentHashMap<>();

    public WatchedQueryMatcher(QueryCounterReader reader, WatchedQueryStore store) {
        this.reader = reader;
        this.store = store;
    }

    /** 관심 쿼리 id. executed는 이번 분에 실행된 queryid */
    public Set<Long> ids(UUID connectionId, Collection<Long> executed) {
        Set<Long> ids = store.ids(connectionId);
        Map<String, Integer> fingerprints = store.fingerprints(connectionId);
        if (fingerprints.isEmpty() || executed.isEmpty()) {
            return ids;
        }
        Map<Long, String> cache = known.computeIfAbsent(connectionId, k -> new ConcurrentHashMap<>());
        if (cache.size() > CACHE_LIMIT) {
            cache.clear();
        }
        List<Long> unread = executed.stream().filter(id -> !ids.contains(id) && !cache.containsKey(id))
                .limit(TEXTS_PER_RUN).toList();
        if (!unread.isEmpty()) {
            Map<Long, String> texts = reader.texts(connectionId, unread, Integer.MAX_VALUE);
            for (Long id : unread) {
                String text = texts.get(id);
                cache.put(id, text == null ? UNKNOWN : SqlFingerprint.of(text).orElse(UNKNOWN));
            }
        }
        for (Long id : executed) {
            String fingerprint = cache.get(id);
            if (fingerprint == null || fingerprint.isEmpty() || ids.contains(id)) {
                continue;
            }
            Integer count = fingerprints.get(fingerprint);
            if (count != null && count < IDS_PER_FINGERPRINT) {
                store.adopt(connectionId, id, fingerprint);
                fingerprints.put(fingerprint, count + 1);
                ids.add(id);
            }
        }
        return ids;
    }

    /** 지워진 연결의 기억을 버린다 */
    public void retain(Set<UUID> connectionIds) {
        known.keySet().retainAll(connectionIds);
    }
}
