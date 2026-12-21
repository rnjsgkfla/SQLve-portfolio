package com.dbdbdeep.domain.targetdb.service;

import com.dbdbdeep.domain.targetdb.config.TargetDbConfig;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import com.dbdbdeep.domain.targetdb.dto.ExplainMode;
import com.dbdbdeep.domain.targetdb.dto.PlanResult;
import com.dbdbdeep.domain.targetdb.dto.SqlErrorDetail;
import com.dbdbdeep.domain.targetdb.exception.PlanLockTimeoutException;
import com.dbdbdeep.domain.targetdb.exception.PlanTimeoutException;
import com.dbdbdeep.domain.targetdb.exception.TargetSqlException;
import com.dbdbdeep.domain.targetdb.exception.UnsafeSqlException;
import com.dbdbdeep.domain.targetdb.exception.UnsafeSqlReason;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import javax.sql.DataSource;
import lombok.extern.slf4j.Slf4j;
import org.postgresql.util.PSQLException;
import org.postgresql.util.ServerErrorMessage;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 대상 DB에서 실행계획을 가져온다(계획 5.7절의 안전장치).
 *
 * <ol>
 *   <li>SQL 안전 검사</li>
 *   <li>대상 DB 전용 읽기 전용 트랜잭션 시작, {@code transaction_read_only}와 {@code statement_timeout} 적용</li>
 *   <li>일반 {@link Statement}로 EXPLAIN 실행 (PreparedStatement는 {@code ?}를 파라미터로 해석하므로 쓰지 않음)</li>
 *   <li>결과와 상관없이 항상 ROLLBACK</li>
 * </ol>
 *
 * <p>1-B에서 접속 정보를 등록할 수 있게 되면 {@link #explain(DataSource, String, ExplainMode)}에 해당 DataSource를 넘긴다.
 */
@Slf4j
@Service
public class TargetDbPlanService {

    private static final String QUERY_CANCELED = "57014";
    private static final String READ_ONLY_SQL_TRANSACTION = "25006";
    private static final String INSUFFICIENT_PRIVILEGE = "42501";
    private static final String LOCK_NOT_AVAILABLE = "55P03";

    private final SqlSafetyValidator validator;
    private final DataSource defaultDataSource;
    private final String statementTimeout;
    private final boolean production;

    /** 검사기, 기본 대상 DB, 시간 상한 설정 주입 */
    public TargetDbPlanService(SqlSafetyValidator validator,
                               @Qualifier(TargetDbConfig.DATA_SOURCE) DataSource defaultDataSource,
                               TargetDbProperties properties) {
        this.validator = validator;
        this.defaultDataSource = defaultDataSource;
        this.statementTimeout = properties.statementTimeout();
        this.production = properties.environment() == TargetDbProperties.Environment.PRODUCTION;
    }

    /** 설정 파일의 대상 DB에서 실행계획을 가져온다. 운영 DB면 실측(쿼리 실행)을 거부한다 */
    public PlanResult explain(String sql, ExplainMode mode) {
        if (production && mode == ExplainMode.MEASURED) {
            // 파이프라인이 먼저 건너뛰므로 여기까지 오면 코드 오류다. 운영 DB에서 쿼리가 실행되지 않게 마지막으로 막는다
            throw new IllegalStateException("운영 DB에서는 실측(EXPLAIN ANALYZE)을 하지 않습니다");
        }
        return explain(defaultDataSource, sql, mode);
    }

    /** 지정한 DB에서 검사 → 읽기 전용 트랜잭션 → EXPLAIN → ROLLBACK */
    public PlanResult explain(DataSource dataSource, String sql, ExplainMode mode) {
        String safeSql = validator.validate(sql);
        // 검사기가 앞쪽 공백을 잘라낸 만큼 오류 위치를 원문 기준으로 되돌릴 때 쓴다.
        SqlSource source = new SqlSource(sql, sql.length() - sql.stripLeading().length());

        TransactionTemplate transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        transaction.setReadOnly(true);
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);

        return transaction.execute(status -> {
            // 성공해도 남기지 않는다. EXPLAIN ANALYZE는 쿼리를 실제로 실행하기 때문이다.
            status.setRollbackOnly();
            return jdbc.execute((ConnectionCallback<PlanResult>) connection -> run(connection, safeSql, mode, source));
        });
    }

    /** 트랜잭션 안에서 안전 설정 적용 후 EXPLAIN 실행 */
    private PlanResult run(Connection connection, String sql, ExplainMode mode, SqlSource source) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("SET LOCAL transaction_read_only = on");
        }
        // 설정값이라도 SQL에 이어 붙이지 않고 파라미터로 넘긴다. true = 이 트랜잭션에만 적용
        try (PreparedStatement timeout = connection.prepareStatement("select set_config('statement_timeout', ?, true)")) {
            timeout.setString(1, statementTimeout);
            timeout.execute();
        }

        long start = System.nanoTime();
        try (Statement statement = connection.createStatement();
             ResultSet rs = statement.executeQuery(mode.prefix() + sql)) {
            if (!rs.next()) {
                throw new IllegalStateException("EXPLAIN 결과가 비어 있습니다");
            }
            String planJson = rs.getString(1);
            long elapsedMs = (System.nanoTime() - start) / 1_000_000;
            log.info("실행계획 조회 {} 완료: SQL {}자, {}ms", mode, sql.length(), elapsedMs);
            return new PlanResult(mode, planJson, elapsedMs);
        } catch (SQLException e) {
            throw translate(e, mode, source);
        }
    }

    /** SQLState → 서비스 예외 변환 (해당 없으면 원래 예외 다시 던짐) */
    private RuntimeException translate(SQLException e, ExplainMode mode, SqlSource source) throws SQLException {
        String state = e.getSQLState();
        if (QUERY_CANCELED.equals(state)) {
            log.info("실행계획 조회 {} 시간 초과({}): SQL {}자", mode, statementTimeout, source.sql().length());
            return new PlanTimeoutException(statementTimeout);
        }
        if (LOCK_NOT_AVAILABLE.equals(state)) {
            log.info("실행계획 조회 {} 잠금 대기 초과: SQL {}자", mode, source.sql().length());
            return new PlanLockTimeoutException();
        }
        if (READ_ONLY_SQL_TRANSACTION.equals(state)) {
            return new UnsafeSqlException(UnsafeSqlReason.READ_ONLY_VIOLATION);
        }
        if (INSUFFICIENT_PRIVILEGE.equals(state)) {
            return userSqlError(e, mode, source, "조회 권한이 없는 대상이 포함되어 있습니다. ");
        }
        // 22(데이터 오류), 42(문법·없는 테이블 등)처럼 사용자 SQL 문제는 DB 오류 문장을 그대로 알려 준다.
        if (state != null && (state.startsWith("22") || state.startsWith("42"))) {
            return userSqlError(e, mode, source, "");
        }
        // 연결 끊김 등 그 밖의 오류는 JdbcTemplate이 Spring 예외로 바꾼다.
        throw e;
    }

    /** PostgreSQL 오류에서 문장·위치·제안을 꺼내 사용자 SQL 오류로 변환 */
    private TargetSqlException userSqlError(SQLException e, ExplainMode mode, SqlSource source, String messagePrefix) {
        ServerErrorMessage server = e instanceof PSQLException psql ? psql.getServerErrorMessage() : null;
        if (server == null) {
            return new TargetSqlException(messagePrefix + e.getMessage(),
                    new SqlErrorDetail(e.getSQLState(), null, null, null, null));
        }
        // PostgreSQL 위치는 EXPLAIN 접두어를 포함한 전송 문자열 기준이고 1부터 센다. 0이면 위치 없음.
        Integer position = null;
        if (server.getPosition() > 0) {
            position = server.getPosition() - 1 - mode.prefix().length() + source.leadingOffset();
        }
        String message = messagePrefix + server.getMessage();
        return new TargetSqlException(message,
                SqlErrorDetail.of(e.getSQLState(), source.sql(), position, server.getHint()));
    }

    /** 사용자가 보낸 SQL 원문과, 검사기가 앞에서 잘라낸 공백 길이 */
    private record SqlSource(String sql, int leadingOffset) {
    }
}
