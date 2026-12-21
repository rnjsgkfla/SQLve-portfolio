package com.dbdbdeep.domain.report.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.dashboard.service.QueryCounterReader;
import com.dbdbdeep.domain.dashboard.service.QueryExampleStore;
import com.dbdbdeep.domain.history.service.QueryStatementStore;
import com.dbdbdeep.domain.incident.entity.Incident;
import com.dbdbdeep.domain.incident.repository.IncidentRepository;
import com.dbdbdeep.domain.querycatalog.service.ServiceQueryNamer;
import com.dbdbdeep.domain.report.dto.ReportQueryView;
import com.dbdbdeep.domain.report.entity.AnalysisReport;
import com.dbdbdeep.domain.targetdb.service.QueryNameGenerator;
import com.dbdbdeep.domain.targetdb.service.SqlFingerprint;
import com.dbdbdeep.global.sql.SqlMasker;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/**
 * 보고서 속 쿼리의 이름·설명·원문(#163).
 *
 * <p>쿼리 이름은 백엔드가 붙인 서비스 쿼리 이름(#196, service_query)을 쓰고, 없으면 그 문장으로 같은 규칙의 이름을 짓는다.
 * 에이전트가 보고서에 넣은 name은 쓰지 않는다(받아도 무시).
 * 영향받는 기존 쿼리는 보고서에 원문이 없어서 저장본(report_query_sql, #217) → query_example(실제 문장)
 * → 에이전트가 준 문장(affected_queries[].query) → query_statement($n 문장) → 대상 DB pg_stat_statements 순으로 채운다.
 * 수집본은 7일이면 지워지므로, 처음 찾은 원문을 보고서마다 저장해 계속 쓴다. 가리기는 응답할 때 한다.
 * 도메인(폴더)은 서비스 쿼리 목록(service_query.folder)에서 지문으로 찾는다.
 */
@Slf4j
@Service
public class ReportQueryService {

    static final String DEFAULT_TARGET = "default";
    static final String SUBJECT = "SUBJECT";
    static final String AFFECTED = "AFFECTED";

    private final ServiceQueryNamer names;
    private final QueryExampleStore examples;
    private final QueryStatementStore statements;
    private final AnalysisRequestRepository analyses;
    private final IncidentRepository incidents;
    private final ReportQuerySqlStore pinned;
    private final QueryCounterReader counters;

    public ReportQueryService(ServiceQueryNamer names, QueryExampleStore examples, QueryStatementStore statements,
                              AnalysisRequestRepository analyses, IncidentRepository incidents,
                              ReportQuerySqlStore pinned, QueryCounterReader counters) {
        this.pinned = pinned;
        this.counters = counters;
        this.names = names;
        this.examples = examples;
        this.statements = statements;
        this.analyses = analyses;
        this.incidents = incidents;
    }

    /** 화면용 쿼리 목록. report는 가리기 전 원문, masked면 원문·설명의 상수를 가린다 */
    public List<ReportQueryView> views(AnalysisReport r, JsonNode report, boolean masked) {
        List<Item> items = items(report);
        if (items.isEmpty()) {
            return List.of();
        }
        String target = target(r);
        UUID connectionId = DEFAULT_TARGET.equals(target) ? null : UUID.fromString(target);
        Set<Long> ids = new LinkedHashSet<>();
        items.forEach(i -> {
            if (i.queryId() != null) {
                ids.add(i.queryId());
            }
        });
        Map<Long, ReportQuerySqlStore.Stored> stored = Map.of();
        try {
            if (r.getReportId() != null) {
                stored = pinned.find(r.getReportId());
            }
        } catch (RuntimeException e) {
            log.warn("보고서 쿼리 원문 저장본을 읽지 못함: reportId={}", r.getReportId(), e);
        }
        Set<Long> missing = new LinkedHashSet<>(ids);
        missing.removeAll(stored.keySet());
        Map<String, String> saved = Map.of();
        Map<String, String> folders = Map.of();
        Map<Long, String> found = Map.of();
        Map<Long, String> live = Map.of();
        Map<Long, QueryStatementStore.Statement> normalized = Map.of();
        try {
            if (connectionId != null) {
                // 수집(query_example·query_statement)은 등록한 연결만 한다. 기본 대상은 원문을 찾지 않는다
                if (!ids.isEmpty()) {
                    // 이름·도메인을 찾을 지문 때문에 저장본이 있어도 대표 문장은 읽는다
                    normalized = statements.find(connectionId, ids);
                }
                if (!missing.isEmpty()) {
                    found = examples.find(connectionId);
                    live = liveTexts(connectionId, missing, found, normalized, items);
                }
            }
        } catch (RuntimeException e) {
            log.warn("보고서 쿼리 정보를 읽지 못함: reportId={}", r.getReportId(), e);
        }
        Map<Long, ReportQuerySqlStore.Stored> fresh = new HashMap<>();
        List<Resolved> resolved = new ArrayList<>(items.size());
        Set<String> fingerprints = new LinkedHashSet<>();
        for (Item i : items) {
            String sql = i.sql();
            String kind = sql == null ? null : "INPUT";
            if (sql == null && i.queryId() != null) {
                Long id = i.queryId();
                if (stored.containsKey(id)) {
                    sql = stored.get(id).sql();
                    kind = stored.get(id).kind();
                } else {
                    if (found.containsKey(id)) {
                        sql = found.get(id);
                        kind = "EXAMPLE";
                    } else if (i.query() != null) {
                        sql = i.query();
                        kind = "NORMALIZED";
                    } else if (normalized.containsKey(id)) {
                        sql = normalized.get(id).query();
                        kind = "NORMALIZED";
                    } else if (live.containsKey(id)) {
                        sql = live.get(id);
                        kind = "NORMALIZED";
                    }
                    if (sql != null) {
                        fresh.put(id, new ReportQuerySqlStore.Stored(sql, kind));
                    }
                }
            }
            String fingerprint = fingerprint(i, sql, normalized);
            if (fingerprint != null) {
                fingerprints.add(fingerprint);
            }
            resolved.add(new Resolved(i, sql, kind, fingerprint));
        }
        try {
            if (!fresh.isEmpty() && r.getReportId() != null) {
                pinned.save(r.getReportId(), fresh);
            }
        } catch (RuntimeException e) {
            log.warn("보고서 쿼리 원문을 저장하지 못함: reportId={}", r.getReportId(), e);
        }
        try {
            if (connectionId != null && !fingerprints.isEmpty()) {
                saved = names.names(connectionId, fingerprints);
                folders = names.folders(connectionId, fingerprints);
            }
        } catch (RuntimeException e) {
            log.warn("보고서 쿼리 이름·도메인을 읽지 못함: reportId={}", r.getReportId(), e);
        }
        List<ReportQueryView> views = new ArrayList<>(items.size());
        for (Resolved x : resolved) {
            Item i = x.item();
            String name = x.fingerprint() != null && saved.containsKey(x.fingerprint()) ? saved.get(x.fingerprint())
                    : x.sql() != null ? QueryNameGenerator.name(x.sql()) : null;
            String folder = x.fingerprint() == null ? null : folders.get(x.fingerprint());
            views.add(new ReportQueryView(i.role(), i.queryId() == null ? null : Long.toString(i.queryId()), name,
                    masked ? SqlMasker.message(i.description()) : i.description(),
                    masked ? SqlMasker.sql(x.sql()) : x.sql(), x.kind(), folder));
        }
        return views;
    }

    /** 보고서를 만든 직후 원문을 고정한다(#217). 실패해도 보고서 생성은 막지 않는다 */
    public void pin(AnalysisReport r, JsonNode report) {
        try {
            views(r, report, false);
        } catch (RuntimeException e) {
            log.warn("보고서 쿼리 원문 고정 실패: reportId={}", r.getReportId(), e);
        }
    }

    private record Resolved(Item item, String sql, String kind, String fingerprint) {
    }

    /** 다른 곳에 원문이 없는 queryid만 대상 DB pg_stat_statements에서 읽는다(오래된 보고서). 실패하면 빈 값 */
    private Map<Long, String> liveTexts(UUID connectionId, Set<Long> missing, Map<Long, String> found,
                                       Map<Long, QueryStatementStore.Statement> normalized, List<Item> items) {
        Set<Long> rest = new LinkedHashSet<>(missing);
        rest.removeAll(found.keySet());
        rest.removeAll(normalized.keySet());
        items.forEach(i -> {
            if (i.query() != null) {
                rest.remove(i.queryId());
            }
        });
        if (rest.isEmpty() || counters == null) {
            return Map.of();
        }
        try {
            return counters.texts(connectionId, rest, 100_000);
        } catch (RuntimeException e) {
            log.warn("대상 DB에서 쿼리 원문을 읽지 못함: connectionId={}, queryIds={}", connectionId, rest);
            return Map.of();
        }
    }

    /** 이름·도메인을 찾을 지문: 대표 문장의 지문 → 원문으로 계산 */
    private static String fingerprint(Item i, String sql, Map<Long, QueryStatementStore.Statement> normalized) {
        if (i.queryId() != null && normalized.containsKey(i.queryId()) && normalized.get(i.queryId()).fingerprint() != null) {
            return normalized.get(i.queryId()).fingerprint();
        }
        return sql == null ? null : SqlFingerprint.of(sql).orElse(null);
    }

    /** 이름을 나누는 대상: 분석·장애의 등록 연결 id, 없으면 기본 대상 */
    String target(AnalysisReport r) {
        UUID connectionId = null;
        if (r.getAnalysisId() != null) {
            connectionId = analyses.findById(r.getAnalysisId()).map(AnalysisRequest::getConnectionId).orElse(null);
        } else if (r.getIncidentId() != null) {
            connectionId = incidents.findById(r.getIncidentId()).map(Incident::getConnectionId).orElse(null);
        }
        return connectionId == null ? DEFAULT_TARGET : connectionId.toString();
    }

    record Item(String role, Long queryId, String name, String description, String sql, String query) {
    }

    /** 분석 대상(subject.queries)과 영향받는 기존 쿼리(impact.affected_queries). 같은 쿼리 id는 처음 것만 */
    static List<Item> items(JsonNode report) {
        List<Item> items = new ArrayList<>();
        Set<Long> seen = new LinkedHashSet<>();
        for (JsonNode q : report.path("subject").path("queries")) {
            add(items, seen, new Item(SUBJECT, queryId(q.path("queryid")), text(q.path("name")),
                    text(q.path("description")), text(q.path("sql")), null));
        }
        for (JsonNode q : report.path("impact").path("affected_queries")) {
            add(items, seen, new Item(AFFECTED, queryId(q.path("queryid")), text(q.path("name")),
                    text(q.path("claim")), text(q.path("sql")), text(q.path("query"))));
        }
        return items;
    }

    private static void add(List<Item> items, Set<Long> seen, Item item) {
        if (item.queryId() == null || seen.add(item.queryId())) {
            items.add(item);
        }
    }

    /** queryid는 문자열(부호 있는 64비트)로 오지만 숫자로 와도 받는다 */
    static Long queryId(JsonNode v) {
        try {
            if (v.isIntegralNumber()) {
                return v.longValue();
            }
            if (v.isString() && !v.stringValue().isBlank()) {
                return Long.parseLong(v.stringValue().strip());
            }
        } catch (NumberFormatException e) {
            return null;
        }
        return null;
    }

    private static String text(JsonNode v) {
        return v.isString() && !v.stringValue().isBlank() ? v.stringValue() : null;
    }
}
