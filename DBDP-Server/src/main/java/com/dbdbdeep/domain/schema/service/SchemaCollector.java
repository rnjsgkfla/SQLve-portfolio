package com.dbdbdeep.domain.schema.service;

import com.dbdbdeep.domain.schema.dto.ColumnInfo;
import com.dbdbdeep.domain.schema.dto.ColumnStats;
import com.dbdbdeep.domain.schema.dto.ForeignKeyInfo;
import com.dbdbdeep.domain.schema.dto.IndexInfo;
import com.dbdbdeep.domain.schema.dto.SchemaCatalog;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.domain.schema.exception.SchemaCollectException;
import com.dbdbdeep.domain.targetdb.config.TargetDbConfig;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 대상 DB의 시스템 카탈로그에서 테이블·컬럼·제약·인덱스·통계를 읽는다(B2).
 *
 * <p>테이블마다 조회하지 않고 종류별로 한 번씩(총 5번) 읽은 뒤 테이블 단위로 묶는다.
 * 실행계획 조회와 같이 읽기 전용 트랜잭션 + statement_timeout + 항상 ROLLBACK.
 * 대상은 시스템 스키마를 뺀 일반·파티션 테이블 중 SELECT 권한이 있는 것만이다.
 */
@Slf4j
@Service
public class SchemaCollector {

    private static final String QUERY_CANCELED = "57014";
    private static final String LOCK_NOT_AVAILABLE = "55P03";
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    /** 수집 대상 테이블. 모든 조회가 이 CTE를 기준으로 한다 */
    private static final String TARGETS = """
            with targets as (
                select c.oid, n.nspname as schema_name, c.relname as table_name
                from pg_class c
                join pg_namespace n on n.oid = c.relnamespace
                where c.relkind in ('r', 'p')
                  and n.nspname not in ('pg_catalog', 'information_schema')
                  and n.nspname not like 'pg\\_toast%'
                  and n.nspname not like 'pg\\_temp%'
                  and has_table_privilege(c.oid, 'SELECT')
            )
            """;

    private static final String TABLES_SQL = TARGETS + """
            select t.oid, t.schema_name, t.table_name,
                   obj_description(t.oid, 'pg_class') as comment,
                   c.reltuples::bigint as row_estimate,
                   s.n_live_tup, s.n_dead_tup,
                   pg_relation_size(t.oid) as table_bytes,
                   pg_total_relation_size(t.oid) as total_bytes,
                   greatest(s.last_analyze, s.last_autoanalyze) as last_analyzed
            from targets t
            join pg_class c on c.oid = t.oid
            left join pg_stat_user_tables s on s.relid = t.oid
            order by t.schema_name, t.table_name
            """;

    private static final String COLUMNS_SQL = TARGETS + """
            select a.attrelid as oid, a.attnum, a.attname,
                   format_type(a.atttypid, a.atttypmod) as type,
                   not a.attnotnull as nullable,
                   pg_get_expr(d.adbin, d.adrelid) as default_value
            from pg_attribute a
            join targets t on t.oid = a.attrelid
            left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
            where a.attnum > 0 and not a.attisdropped
            order by a.attrelid, a.attnum
            """;

    /** 제약 정의와 PK/FK/UNIQUE의 컬럼 정보. 컬럼은 제약 정의 순서대로 */
    private static final String CONSTRAINTS_SQL = TARGETS + """
            select con.conrelid as oid, con.conname, con.contype, con.convalidated,
                   pg_get_constraintdef(con.oid) as definition,
                   (select array_agg(a.attname order by k.ord)
                      from unnest(con.conkey) with ordinality k(attnum, ord)
                      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as columns,
                   rn.nspname as ref_schema, rc.relname as ref_table,
                   (select array_agg(a.attname order by k.ord)
                      from unnest(con.confkey) with ordinality k(attnum, ord)
                      join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as ref_columns
            from pg_constraint con
            join targets t on t.oid = con.conrelid
            left join pg_class rc on rc.oid = con.confrelid
            left join pg_namespace rn on rn.oid = rc.relnamespace
            where con.contype in ('p', 'f', 'u', 'c', 'x', 'n')
            order by con.conrelid, con.conname
            """;

    /** 키 컬럼은 pg_get_indexdef(인덱스, 순번)로 받아 표현식 인덱스도 식 그대로 나온다 */
    private static final String INDEXES_SQL = TARGETS + """
            select i.indrelid as oid, ic.relname as name, i.indisunique, i.indisprimary, am.amname as method,
                   (select array_agg(pg_get_indexdef(i.indexrelid, g, true) order by g)
                      from generate_series(1, i.indnkeyatts) g) as columns,
                   pg_get_expr(i.indpred, i.indrelid) as predicate,
                   pg_get_indexdef(i.indexrelid) as definition,
                   pg_relation_size(i.indexrelid) as size_bytes,
                   su.idx_scan
            from pg_index i
            join targets t on t.oid = i.indrelid
            join pg_class ic on ic.oid = i.indexrelid
            join pg_am am on am.oid = ic.relam
            left join pg_stat_user_indexes su on su.indexrelid = i.indexrelid
            order by i.indrelid, ic.relname
            """;

    /** 상속 통계(inherited=true)는 파티션 부모용이라 일반 통계만 쓴다 */
    private static final String STATS_SQL = TARGETS + """
            select t.oid, s.attname, s.null_frac, s.n_distinct, s.correlation, s.avg_width
            from pg_stats s
            join targets t on t.schema_name = s.schemaname and t.table_name = s.tablename
            where not s.inherited
            """;

    private final DataSource defaultDataSource;
    private final String statementTimeout;

    /** 기본 대상 DB와 시간 상한 설정 주입 */
    public SchemaCollector(@Qualifier(TargetDbConfig.DATA_SOURCE) DataSource defaultDataSource,
                           TargetDbProperties properties) {
        this.defaultDataSource = defaultDataSource;
        this.statementTimeout = properties.statementTimeout();
    }

    /** 설정 파일의 대상 DB에서 수집 */
    public SchemaCatalog collect() {
        return collect(defaultDataSource);
    }

    /** 지정한 DB에서 수집(B3에서 등록한 연결의 DataSource를 넘김) */
    public SchemaCatalog collect(DataSource dataSource) {
        TransactionTemplate transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        transaction.setReadOnly(true);
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        long start = System.nanoTime();
        try {
            SchemaCatalog catalog = transaction.execute(status -> {
                status.setRollbackOnly();
                jdbc.execute("SET LOCAL transaction_read_only = on");
                jdbc.queryForObject("select set_config('statement_timeout', ?, true)", String.class, statementTimeout);
                return read(jdbc);
            });
            log.info("스키마 수집 완료: 테이블 {}개, {}ms", catalog.tables().size(), (System.nanoTime() - start) / 1_000_000);
            return catalog;
        } catch (DataAccessException e) {
            if (e instanceof QueryTimeoutException || QUERY_CANCELED.equals(sqlState(e))) {
                throw new SchemaCollectException("스키마 수집이 시간 상한(" + statementTimeout + ")을 넘었습니다.");
            }
            if (LOCK_NOT_AVAILABLE.equals(sqlState(e))) {
                throw new SchemaCollectException("다른 작업이 테이블을 잠그고 있어 스키마를 읽지 못했습니다. 잠시 뒤 다시 수집해 주세요.");
            }
            log.warn("스키마 수집 실패", e);
            throw new SchemaCollectException("대상 DB에서 스키마를 읽지 못했습니다.");
        }
    }

    /** 종류별로 읽어 테이블 단위로 조립 */
    private SchemaCatalog read(JdbcTemplate jdbc) {
        String version = jdbc.queryForObject("show server_version", String.class);

        Map<Long, TableParts> parts = new LinkedHashMap<>();
        jdbc.query(TABLES_SQL, rs -> {
            parts.put(rs.getLong("oid"), new TableParts(TableInfo.builder()
                    .schema(rs.getString("schema_name"))
                    .name(rs.getString("table_name"))
                    .comment(rs.getString("comment"))
                    // PG14부터 한 번도 ANALYZE하지 않은 테이블은 -1
                    .rowEstimate(positiveOrNull(rs.getLong("row_estimate")))
                    .liveRows(longOrNull(rs, "n_live_tup"))
                    .deadRows(longOrNull(rs, "n_dead_tup"))
                    .tableBytes(rs.getLong("table_bytes"))
                    .totalBytes(rs.getLong("total_bytes"))
                    .lastAnalyzedAt(seoul(rs.getObject("last_analyzed", OffsetDateTime.class)))));
        });

        Map<Long, Map<String, ColumnStats>> stats = new HashMap<>();
        jdbc.query(STATS_SQL, rs -> {
            stats.computeIfAbsent(rs.getLong("oid"), k -> new HashMap<>()).put(rs.getString("attname"),
                    new ColumnStats(doubleOrNull(rs, "null_frac"), doubleOrNull(rs, "n_distinct"),
                            doubleOrNull(rs, "correlation"), intOrNull(rs, "avg_width")));
        });

        jdbc.query(COLUMNS_SQL, rs -> {
            long oid = rs.getLong("oid");
            String name = rs.getString("attname");
            part(parts, oid).columns.add(new ColumnInfo(rs.getInt("attnum"), name, rs.getString("type"),
                    rs.getBoolean("nullable"), rs.getString("default_value"),
                    stats.getOrDefault(oid, Map.of()).get(name)));
        });

        jdbc.query(CONSTRAINTS_SQL, rs -> {
            TableParts p = part(parts, rs.getLong("oid"));
            p.constraintDefinitions.add(rs.getString("definition") + " | validated=" + rs.getBoolean("convalidated"));
            List<String> columns = strings(rs.getArray("columns"));
            switch (rs.getString("contype")) {
                case "p" -> p.primaryKey.addAll(columns);
                case "u" -> p.uniqueKeys.add(columns);
                case "f" -> p.foreignKeys.add(new ForeignKeyInfo(rs.getString("conname"), columns,
                        rs.getString("ref_schema"), rs.getString("ref_table"), strings(rs.getArray("ref_columns"))));
                default -> { }
            }
        });

        jdbc.query(INDEXES_SQL, rs -> {
            part(parts, rs.getLong("oid")).indexes.add(new IndexInfo(rs.getString("name"),
                    strings(rs.getArray("columns")), rs.getBoolean("indisunique"), rs.getBoolean("indisprimary"),
                    rs.getString("method"), rs.getString("predicate"), rs.getString("definition"),
                    rs.getLong("size_bytes"), longOrNull(rs, "idx_scan")));
        });

        List<TableInfo> tables = parts.values().stream().map(TableParts::build).toList();
        return new SchemaCatalog(version, tables);
    }

    /** 첫 조회 뒤 테이블이 새로 생긴 경우(동시 DDL)는 결과에 넣지 않을 임시 객체를 돌려준다 */
    private static TableParts part(Map<Long, TableParts> parts, long oid) {
        TableParts found = parts.get(oid);
        return found != null ? found : new TableParts(TableInfo.builder());
    }

    /** 원인 중 첫 SQLException의 SQLState */
    private static String sqlState(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof SQLException sql) {
                return sql.getSQLState();
            }
        }
        return null;
    }

    private static List<String> strings(Array array) throws SQLException {
        return array == null ? List.of() : List.copyOf(Arrays.asList((String[]) array.getArray()));
    }

    private static Long positiveOrNull(long value) {
        return value < 0 ? null : value;
    }

    private static Long longOrNull(ResultSet rs, String column) throws SQLException {
        long value = rs.getLong(column);
        return rs.wasNull() ? null : value;
    }

    private static Double doubleOrNull(ResultSet rs, String column) throws SQLException {
        double value = rs.getDouble(column);
        return rs.wasNull() ? null : value;
    }

    private static Integer intOrNull(ResultSet rs, String column) throws SQLException {
        int value = rs.getInt(column);
        return rs.wasNull() ? null : value;
    }

    private static OffsetDateTime seoul(OffsetDateTime time) {
        return time == null ? null : time.atZoneSameInstant(SEOUL).toOffsetDateTime();
    }

    /** 조립 중인 테이블 1개 */
    private static final class TableParts {

        final TableInfo.TableInfoBuilder base;
        final List<ColumnInfo> columns = new ArrayList<>();
        final List<String> primaryKey = new ArrayList<>();
        final List<ForeignKeyInfo> foreignKeys = new ArrayList<>();
        final List<List<String>> uniqueKeys = new ArrayList<>();
        final List<String> constraintDefinitions = new ArrayList<>();
        final List<IndexInfo> indexes = new ArrayList<>();

        TableParts(TableInfo.TableInfoBuilder base) {
            this.base = base;
        }

        TableInfo build() {
            return base.columns(List.copyOf(columns))
                    .primaryKey(List.copyOf(primaryKey))
                    .foreignKeys(List.copyOf(foreignKeys))
                    .uniqueKeys(List.copyOf(uniqueKeys))
                    .constraintDefinitions(List.copyOf(constraintDefinitions))
                    .indexes(List.copyOf(indexes))
                    .build();
        }
    }
}
