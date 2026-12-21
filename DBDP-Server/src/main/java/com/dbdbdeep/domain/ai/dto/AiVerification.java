package com.dbdbdeep.domain.ai.dto;

/** 개선안 검증 응답. improvementPercent는 검증하지 않았으면 null */
public record AiVerification(VerificationStatus status, String reason, Double improvementPercent) {
}
