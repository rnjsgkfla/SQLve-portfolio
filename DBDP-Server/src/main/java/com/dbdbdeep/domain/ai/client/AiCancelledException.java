package com.dbdbdeep.domain.ai.client;

/** 사용자가 분석을 취소해 진행을 멈춘다. 파이프라인은 실패가 아니라 취소로 끝낸다 */
public class AiCancelledException extends RuntimeException {

    public AiCancelledException() {
        super("사용자가 분석을 취소했습니다.");
    }
}
