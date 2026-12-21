package com.dbdbdeep.domain.connection.entity;

/** 마지막 접속 테스트 결과 */
public enum ConnectionStatus {
    /** 아직 테스트하지 않았거나 접속 정보가 바뀜 */
    UNKNOWN,
    OK,
    FAILED
}
