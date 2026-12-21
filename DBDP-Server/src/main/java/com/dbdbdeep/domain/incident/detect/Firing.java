package com.dbdbdeep.domain.incident.detect;

/**
 * 이번 감지에서 걸린 규칙 하나.
 *
 * @param severity warning · critical (Alertmanager 등급)
 * @param summary  관측 사실만 적은 한 문장(원인 추정·조치 제안 금지, DBDP-Agent api-spec 3.1.3)
 * @param value    현재값(annotations.value)
 * @param expr     규칙이 잰 PromQL. 세션 규칙은 null
 */
public record Firing(DetectionRule rule, String severity, String summary, String value, String expr) {

    public boolean critical() {
        return "critical".equals(severity);
    }
}
