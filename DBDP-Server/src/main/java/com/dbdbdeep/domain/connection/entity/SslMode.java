package com.dbdbdeep.domain.connection.entity;

/** PostgreSQL JDBC sslmode */
public enum SslMode {
    DISABLE("disable"),
    PREFER("prefer"),
    REQUIRE("require"),
    VERIFY_FULL("verify-full");

    private final String jdbcValue;

    SslMode(String jdbcValue) {
        this.jdbcValue = jdbcValue;
    }

    /** JDBC URL에 넣는 값 */
    public String jdbcValue() {
        return jdbcValue;
    }
}
