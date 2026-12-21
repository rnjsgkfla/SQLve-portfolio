package com.dbdbdeep.domain.ai.client;

import com.dbdbdeep.domain.ai.dto.AiDiagnoseRequest;
import com.dbdbdeep.domain.ai.dto.AiDiagnosis;
import com.dbdbdeep.domain.ai.dto.AiVerification;
import com.dbdbdeep.domain.ai.dto.AiVerifyRequest;

/** AI 서버 호출. ai.mode로 구현체를 고른다(stub | http). 형식은 docs/ai-contract.md */
public interface AiClient {

    /** 구조 분석 + 병목 진단 + 판정 */
    AiDiagnosis diagnose(AiDiagnoseRequest request);

    /** 개선안 검증 (1-A는 stub만) */
    AiVerification verify(AiVerifyRequest request);
}
