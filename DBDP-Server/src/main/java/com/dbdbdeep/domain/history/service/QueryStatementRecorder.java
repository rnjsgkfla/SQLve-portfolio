package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.dashboard.service.QueryCounterReader;
import com.dbdbdeep.domain.history.service.QueryStatementStore.Statement;
import com.dbdbdeep.domain.querycatalog.service.ServiceQueryNamer;
import com.dbdbdeep.domain.targetdb.service.SqlFingerprint;
import com.dbdbdeep.domain.targetdb.service.SqlTables;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 1분 수집에서 쿼리 문장 목록을 채운다(#159). 그 분에 실행된 queryid의 마지막으로 본 시각을 고치고, 행이 없는 것
 * (처음 보는 것, 보관 기간 정리로 지워진 것)만 pg_stat_statements 문장을 읽는다(queryid → 문장은 바뀌지 않는다).
 * 행이 있는지는 매분 앱 DB가 답하므로 메모리에 따로 기억하지 않는다. 실패해도 지표 수집에는 영향이 없다.
 * 새 문장을 남기면 서비스 쿼리 이름(#196)을 붙이고, 서비스 쿼리 목록(service_query)에서 문장이 빈 지문은 전체 문장으로 채운다.
 */
@Slf4j
@Component
public class QueryStatementRecorder {

    /** 한 번에 문장을 읽는 queryid 상한. 처음 켠 직후에도 수집이 오래 걸리지 않게 한다. 남은 것은 다음 분에 읽는다 */
    static final int TEXTS_PER_RUN = 200;

    private final QueryCounterReader reader;
    private final QueryStatementStore store;
    /** 없으면(테스트) 이름을 붙이지 않는다 */
    private final ServiceQueryNamer namer;

    @Autowired
    public QueryStatementRecorder(QueryCounterReader reader, QueryStatementStore store, ServiceQueryNamer namer) {
        this.reader = reader;
        this.store = store;
        this.namer = namer;
    }

    public QueryStatementRecorder(QueryCounterReader reader, QueryStatementStore store) {
        this(reader, store, null);
    }

    /** executed: 이번 분에 실행된 queryid, at: 수집 시각(대상 DB 시각) */
    public void record(UUID connectionId, Collection<Long> executed, Instant at) {
        if (executed.isEmpty()) {
            return;
        }
        try {
            Set<Long> kept = store.touch(connectionId, executed, at);
            List<Long> unread = executed.stream().filter(id -> !kept.contains(id)).distinct().limit(TEXTS_PER_RUN)
                    .toList();
            // 이미 있는 문장이라도 서비스 쿼리 문장이 비어 있으면(옛 이름 이전, 잘린 저장본) 전체 문장을 다시 읽는다
            List<Long> unfilled = namer == null || kept.isEmpty() ? List.of()
                    : namer.missingSql(connectionId, kept).stream().limit(TEXTS_PER_RUN).toList();
            if (unread.isEmpty() && unfilled.isEmpty()) {
                return;
            }
            List<Long> toRead = new ArrayList<>(unread);
            toRead.addAll(unfilled);
            Map<Long, String> texts = reader.texts(connectionId, toRead, Integer.MAX_VALUE);
            List<Statement> statements = new ArrayList<>();
            for (Long id : unread) {
                String text = texts.get(id);
                if (text != null && !text.isBlank()) {
                    statements.add(new Statement(id, text, SqlFingerprint.of(text).orElse(null), SqlTables.command(text),
                            SqlTables.of(text), at, at));
                }
            }
            store.insert(connectionId, statements);
            if (namer == null) {
                return;
            }
            if (!statements.isEmpty()) {
                namer.nameForConnection(connectionId);
            }
            Map<String, String> full = new HashMap<>();
            for (String text : texts.values()) {
                if (text != null && !text.isBlank()) {
                    SqlFingerprint.of(text).ifPresent(fp -> full.putIfAbsent(fp, text));
                }
            }
            namer.fillSql(connectionId, full);
        } catch (RuntimeException e) {
            log.debug("쿼리 문장 목록 수집 실패 connectionId={} {}", connectionId, e.toString());
        }
    }
}
