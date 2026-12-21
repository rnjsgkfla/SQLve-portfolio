package com.dbdbdeep.domain.rewrite.service;

import com.dbdbdeep.domain.report.dto.ReportCaseDetail;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 보고서에 붙일 승인 사례 상세(#124). 사례 저장소를 못 읽어도 보고서는 사례 ID만으로 보여 줄 수 있으므로
 * 어떤 오류도 밖으로 내지 않고 비운다.
 *
 * <p>조회는 바깥 트랜잭션의 커넥션을 그대로 쓰되 세이브포인트(NESTED) 안에서 한다. PostgreSQL은 문장 하나가
 * 실패하면 트랜잭션 전체를 중단 상태로 두므로, 세이브포인트로 되돌리지 않으면 이미 저장한 보고서까지 커밋되지
 * 않는다. 바깥 트랜잭션이 없으면 새로 연다.
 */
@Slf4j
@Service
public class CaseDetailService {

    private static final String FIND = """
            SELECT CAST(c.wire_case AS text), c.approval_status,
                   CAST(c.record->'validation'->'historical'->'timings' AS text)
            FROM case_store.tuning_cases c WHERE c.case_id = ?
            """;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate savepoint;
    private final JsonMapper json;

    public CaseDetailService(JdbcTemplate jdbc, PlatformTransactionManager transactions, JsonMapper json) {
        this.jdbc = jdbc;
        this.savepoint = new TransactionTemplate(transactions);
        this.savepoint.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
        this.json = json;
    }

    public Optional<ReportCaseDetail> find(String caseId, Double retrievalScore) {
        if (caseId == null || caseId.isBlank()) {
            return Optional.empty();
        }
        try {
            List<Row> rows = savepoint.execute(status -> jdbc.query(FIND,
                    (rs, n) -> new Row(rs.getString(1), rs.getString(2), rs.getString(3)), caseId));
            return rows == null || rows.isEmpty() ? Optional.empty()
                    : Optional.of(toDetail(caseId, retrievalScore, rows.get(0)));
        } catch (RuntimeException e) {
            log.warn("사례 상세를 읽지 못해 비움: caseId={}", caseId, e);
            return Optional.empty();
        }
    }

    private ReportCaseDetail toDetail(String caseId, Double retrievalScore, Row row) {
        JsonNode wire = row.wireCase() == null ? json.missingNode() : json.readTree(row.wireCase());
        JsonNode timings = row.timings() == null ? json.missingNode() : json.readTree(row.timings());
        List<String> bottlenecks = new ArrayList<>();
        wire.path("bottlenecks").forEach(b -> {
            if (b.isString()) {
                bottlenecks.add(b.stringValue());
            }
        });
        return new ReportCaseDetail(caseId, row.approvalStatus(), text(wire.path("approved_by")),
                time(wire.path("approved_at")), text(wire.path("strategy")), text(wire.path("explanation")),
                bottlenecks, text(wire.path("target_id")), text(wire.path("db_key")), retrievalScore,
                number(timings.path("original").path("median_ms")), number(timings.path("rewritten").path("median_ms")));
    }

    private record Row(String wireCase, String approvalStatus, String timings) {
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.stringValue() : null;
    }

    private static Double number(JsonNode node) {
        return node.isNumber() ? node.doubleValue() : null;
    }

    private static OffsetDateTime time(JsonNode node) {
        try {
            return node.isString() ? OffsetDateTime.parse(node.stringValue()) : null;
        } catch (DateTimeParseException e) {
            return null;
        }
    }
}
