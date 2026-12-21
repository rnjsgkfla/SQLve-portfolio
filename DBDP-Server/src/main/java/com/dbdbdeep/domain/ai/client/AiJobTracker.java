package com.dbdbdeep.domain.ai.client;

import java.util.UUID;

/**
 * 비동기 AI 에이전트 작업의 기록과 취소 확인. 클라이언트가 접수·상태 변화·종료를 알리고, 조회할 때마다 취소 요청을 확인한다.
 * 구현은 분석 도메인(AnalysisAiJobService)이 맡는다.
 */
public interface AiJobTracker {

    /** 접수됨 */
    void submitted(UUID analysisId, String agent, String externalId, String status, String targetId,
                   String environment);

    /** 상태가 바뀜. 끝났으면 errorCode·resultJson(응답 원문)도 함께 */
    void updated(UUID analysisId, String status, String errorCode, String resultJson);

    /** 사용자가 이 분석의 취소를 요청했는지 */
    boolean cancelRequested(UUID analysisId);
}
