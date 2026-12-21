package com.dbdbdeep.domain.dbservice.dto;

/** DB 엔진. 지금은 PostgreSQL만 연결할 수 있고, 나머지는 화면 필터 자리만 둔다 */
public enum DbEngine {
    POSTGRESQL, MYSQL, MARIADB
}
