package com.dbdbdeep.domain.connection.entity;

/**
 * 연결한 DB의 환경. 운영(PRODUCTION)이면 실측(EXPLAIN ANALYZE)을 하지 않는다. 쿼리를 실제로 실행하기 때문이다.
 * 모르면 안전한 쪽(PRODUCTION)으로 본다.
 */
public enum DbEnvironment {
    STAGING,
    PRODUCTION;

    /** 실측을 해도 되는지 */
    public boolean measureAllowed() {
        return this != PRODUCTION;
    }
}
