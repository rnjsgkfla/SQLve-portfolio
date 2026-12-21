package com.dbdbdeep.domain.targetdb.service;

import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import com.dbdbdeep.domain.targetdb.exception.UnsafeSqlException;
import com.dbdbdeep.domain.targetdb.exception.UnsafeSqlReason;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 분석할 SQL이 읽기 전용 조회 한 문장인지 검사한다(계획 5.7절).
 *
 * <p>첫 관문일 뿐이다. 실제 실행은 읽기 전용 트랜잭션과 SELECT 권한만 있는 계정으로 한 번 더 막는다.
 */
@Component
public class SqlSafetyValidator {

    // 조회 SELECT 쿼리를 제외한, 데이터·스키마·세션을 바꾸는 키워드
    private static final Set<String> FORBIDDEN_KEYWORDS = Set.of(
            "insert", "update", "delete", "merge", "upsert",
            "create", "alter", "drop", "truncate", "rename",
            "grant", "revoke", "copy", "call", "do",
            "vacuum", "analyze", "cluster", "reindex", "refresh", "lock",
            "set", "reset", "discard", "listen", "notify", "unlisten",
            "prepare", "execute", "deallocate",
            "begin", "commit", "rollback", "savepoint", "release", "abort",
            "comment", "security", "import", "load", "checkpoint",
            "into");

    /** SELECT 안에서도 서버 설정·세션·파일에 영향을 줄 수 있는 함수. 이름 뒤에 (가 올 때만 막는다. */
    private static final Set<String> FORBIDDEN_FUNCTIONS = Set.of(
            "set_config", "pg_reload_conf", "pg_rotate_logfile",
            "pg_terminate_backend", "pg_cancel_backend",
            "pg_read_file", "pg_read_binary_file", "pg_ls_dir", "pg_stat_file",
            "lo_import", "lo_export", "dblink", "dblink_exec", "dblink_connect");

    /** 세션 단위 잠금은 롤백해도 풀리지 않고 커넥션 풀에 남으므로 막는다. */
    private static final String ADVISORY_LOCK_PREFIX = "pg_advisory_lock";
    private static final String TRY_ADVISORY_LOCK_PREFIX = "pg_try_advisory_lock";

    private final int maxLength;

    /** 설정의 max-sql-length로 생성 (스프링 Bean용) */
    @Autowired
    public SqlSafetyValidator(TargetDbProperties properties) {
        this(properties.maxSqlLength());
    }

    /** 길이 상한 직접 지정 (테스트용) */
    SqlSafetyValidator(int maxLength) {
        this.maxLength = maxLength;
    }

    /** 검사하고, 통과하면 끝의 세미콜론과 앞뒤 공백을 뗀 SQL을 돌려준다.*/
    public String validate(String sql) {
        if (sql == null || sql.isBlank()) {
            throw new UnsafeSqlException(UnsafeSqlReason.EMPTY);
        }
        if (sql.length() > maxLength) {
            throw new UnsafeSqlException(UnsafeSqlReason.TOO_LONG,
                    "SQL이 너무 깁니다. 최대 " + maxLength + "자까지 넣을 수 있습니다.");
        }

        List<SqlToken> tokens = SqlTokenizer.tokenize(sql);
        int end = checkSingleStatement(tokens);
        List<SqlToken> body = tokens.subList(0, end);
        checkStartsWithSelect(body);
        checkTokens(body);
        return stripTrailingSemicolon(sql.strip());
    }

    /** 세미콜론은 맨 끝 하나만 허용한다. 문장이 끝나는 위치(세미콜론 앞)를 돌려준다. */
    private int checkSingleStatement(List<SqlToken> tokens) {
        for (int i = 0; i < tokens.size(); i++) {
            if (tokens.get(i).type() == SqlToken.Type.SEMICOLON) {
                if (i != tokens.size() - 1) {
                    throw new UnsafeSqlException(UnsafeSqlReason.MULTIPLE_STATEMENTS);
                }
                return i;
            }
        }
        return tokens.size();
    }

    /** 첫 단어가 SELECT/WITH인지 확인 (여는 괄호는 건너뜀) */
    private void checkStartsWithSelect(List<SqlToken> tokens) {
        SqlToken first = tokens.stream()
                .filter(t -> !t.isSymbol("("))
                .findFirst()
                .orElseThrow(() -> new UnsafeSqlException(UnsafeSqlReason.EMPTY));
        if (first.isWord("explain")) {
            throw new UnsafeSqlException(UnsafeSqlReason.EXPLAIN_GIVEN);
        }
        if (!first.isWord("select") && !first.isWord("with")) {
            throw new UnsafeSqlException(UnsafeSqlReason.NOT_SELECT);
        }
    }

    /** 토큰별 검사: 바인드 변수, 단어 */
    private void checkTokens(List<SqlToken> tokens) {
        for (int i = 0; i < tokens.size(); i++) {
            SqlToken token = tokens.get(i);
            switch (token.type()) {
                case POSITIONAL_PARAMETER, QUESTION_MARK -> throw new UnsafeSqlException(UnsafeSqlReason.BIND_PARAMETER);
                case WORD -> checkWord(token.text(), i + 1 < tokens.size() ? tokens.get(i + 1) : null);
                default -> {
                    // 문자열, 따옴표 식별자, 숫자, 기호는 검사하지 않는다.
                }
            }
        }
    }

    /** 단어 검사: 금지 키워드, FOR SHARE 류, 금지 함수 호출 */
    private void checkWord(String word, SqlToken next) {
        if (FORBIDDEN_KEYWORDS.contains(word)) {
            String hint = "into".equals(word) ? " (SELECT ... INTO 포함)" : "";
            throw new UnsafeSqlException(UnsafeSqlReason.FORBIDDEN_KEYWORD,
                    UnsafeSqlReason.FORBIDDEN_KEYWORD.getDefaultMessage() + " 사용한 구문: " + word.toUpperCase() + hint
                            + ". 같은 이름의 컬럼이라면 큰따옴표로 감싸 주세요.");
        }
        // FOR SHARE / FOR KEY SHARE / FOR NO KEY UPDATE (FOR UPDATE는 update로 이미 막힘)
        if ("for".equals(word) && next != null && (next.isWord("share") || next.isWord("key") || next.isWord("no"))) {
            throw new UnsafeSqlException(UnsafeSqlReason.FORBIDDEN_KEYWORD,
                    UnsafeSqlReason.FORBIDDEN_KEYWORD.getDefaultMessage() + " 사용한 구문: FOR " + next.text().toUpperCase());
        }
        boolean calledAsFunction = next != null && next.isSymbol("(");
        if (calledAsFunction && (FORBIDDEN_FUNCTIONS.contains(word)
                || word.startsWith(ADVISORY_LOCK_PREFIX) || word.startsWith(TRY_ADVISORY_LOCK_PREFIX))) {
            throw new UnsafeSqlException(UnsafeSqlReason.FORBIDDEN_FUNCTION,
                    UnsafeSqlReason.FORBIDDEN_FUNCTION.getDefaultMessage() + " 사용한 함수: " + word);
        }
    }

    /** 끝의 세미콜론 제거 */
    private static String stripTrailingSemicolon(String sql) {
        return sql.endsWith(";") ? sql.substring(0, sql.length() - 1).strip() : sql;
    }
}
