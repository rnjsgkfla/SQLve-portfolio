package com.dbdbdeep.domain.ai.dto;

/** 개선안 검증 결과 */
public enum VerificationStatus {
    /** 결과가 같고 성능이 좋아짐 */
    PASSED,
    /** 결과가 다르거나 성능이 나빠짐 */
    FAILED,
    /** 검증하지 않음(1-A stub) */
    SKIPPED
}
