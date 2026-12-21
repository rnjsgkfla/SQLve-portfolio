package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dashboard.dto.QueryStatementView;
import com.dbdbdeep.domain.dashboard.exception.QueryStatementNotFoundException;
import com.dbdbdeep.domain.history.service.QueryStatementStore;
import com.dbdbdeep.domain.history.service.QueryStatementStore.Statement;
import com.dbdbdeep.domain.querycatalog.dto.ServiceQueryView;
import com.dbdbdeep.domain.querycatalog.exception.ServiceQueryNotFoundException;
import com.dbdbdeep.domain.querycatalog.service.ServiceQuerySearch;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 대시보드 쿼리(queryId) 하나의 전체 문장. 산점도·상위 쿼리에서 참조가 없는 쿼리를 눌렀을 때 SQL 입력 화면에 채울 문장을 준다.
 *
 * <ol>
 *   <li>서비스 쿼리 목록(#196): 수집 기록(query_statement)의 지문으로 찾는다. JPA식 이름, 잘리지 않은 $n 문장, 상수가 든 실제
 *   문장(있으면 sqlRef까지)을 그대로 쓴다.</li>
 *   <li>목록에 없으면(서비스에 속하지 않은 연결, 아직 이름을 못 지음) 대상 DB pg_stat_statements에서 문장 전체를 읽는다.</li>
 *   <li>대상 DB를 못 읽으면 수집 기록 저장본(500자에서 잘릴 수 있음)을 쓴다. 셋 다 없으면 404.</li>
 * </ol>
 */
@Slf4j
@Service
public class QueryStatementService {

    /** pg_stat_statements에서 읽는 문장 길이 상한. 사실상 전체 문장 */
    static final int FULL_LENGTH = 100_000;
    /** query_statement 저장 길이(QueryStatementStore.TEXT_LENGTH). 이 길이면 잘린 문장 */
    static final int STORED_LENGTH = 500;
    private static final Pattern PARAMETER = Pattern.compile("\\$\\d+");

    private final DbConnectionRepository connections;
    private final QueryStatementStore statements;
    private final ServiceQuerySearch catalog;
    private final QueryCounterReader reader;
    private final SqlDisplayMasking masking;

    public QueryStatementService(DbConnectionRepository connections, QueryStatementStore statements,
                                 ServiceQuerySearch catalog, QueryCounterReader reader, SqlDisplayMasking masking) {
        this.connections = connections;
        this.statements = statements;
        this.catalog = catalog;
        this.reader = reader;
        this.masking = masking;
    }

    public QueryStatementView statement(UUID connectionId, String queryIdText) {
        DbConnection connection = connections.findById(connectionId).orElseThrow(ConnectionNotFoundException::new);
        long queryId = parse(queryIdText);
        Statement recorded = statements.find(connectionId, List.of(queryId)).get(queryId);

        if (recorded != null && recorded.fingerprint() != null && connection.getServiceId() != null) {
            try {
                return fromCatalog(queryIdText, catalog.detail(connection.getServiceId(), recorded.fingerprint()));
            } catch (ServiceQueryNotFoundException e) {
                // 아직 이름을 짓지 못한 지문: 아래에서 문장만 준다
            }
        }

        String full = readFull(connectionId, queryId);
        if (full != null) {
            return fromText(queryIdText, full, false);
        }
        if (recorded != null && recorded.query() != null) {
            return fromText(queryIdText, recorded.query(), recorded.query().length() >= STORED_LENGTH);
        }
        throw new QueryStatementNotFoundException();
    }

    private String readFull(UUID connectionId, long queryId) {
        try {
            return reader.texts(connectionId, List.of(queryId), FULL_LENGTH).get(queryId);
        } catch (RuntimeException e) {
            log.warn("pg_stat_statements 문장을 읽지 못함: connectionId={}, queryId={}", connectionId, queryId, e);
            return null;
        }
    }

    private static QueryStatementView fromCatalog(String queryId, ServiceQueryView v) {
        return new QueryStatementView(queryId, v.id(), v.name(), v.sql(), v.maskedSql(), v.hasParameters(),
                v.truncated(), v.sqlRef());
    }

    private QueryStatementView fromText(String queryId, String text, boolean truncated) {
        return new QueryStatementView(queryId, null, null, masking.enabled() ? null : text, masking.sql(text),
                PARAMETER.matcher(text).find(), truncated, null);
    }

    /** 응답의 queryId는 부호 없는 64비트 문자열이다(QueryPerformanceService). 형식이 틀리면 없는 쿼리로 본다 */
    private static long parse(String queryId) {
        try {
            return Long.parseUnsignedLong(queryId.strip());
        } catch (NumberFormatException e) {
            throw new QueryStatementNotFoundException();
        }
    }
}
