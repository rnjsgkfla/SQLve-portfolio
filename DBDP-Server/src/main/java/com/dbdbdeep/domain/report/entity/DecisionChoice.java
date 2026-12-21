package com.dbdbdeep.domain.report.entity;

/** 결정 이력의 종류. REQUEST·CANCEL은 개발자, 나머지는 DBA */
public enum DecisionChoice {
    REQUEST(null, false, false),
    CANCEL(null, false, false),
    HOLD(ReportStatus.HOLD, true, true),
    REJECT(ReportStatus.REJECTED, true, false),
    APPROVE(ReportStatus.APPROVED, false, false),
    NO_ACTION(ReportStatus.NO_ACTION, true, true),
    START_TUNING(ReportStatus.TUNING_STARTED, false, true);

    /** DBA 결정이면 결정 뒤 상태 */
    private final ReportStatus result;
    /** 코멘트 필수 */
    private final boolean commentRequired;
    /** 후보 없는 보고서(R7)에서 고를 수 있으면 true, 후보 있는 보고서(R6)용이면 false. HOLD는 둘 다 */
    private final boolean noCandidate;

    DecisionChoice(ReportStatus result, boolean commentRequired, boolean noCandidate) {
        this.result = result;
        this.commentRequired = commentRequired;
        this.noCandidate = noCandidate;
    }

    public ReportStatus result() {
        return result;
    }

    public boolean commentRequired() {
        return commentRequired;
    }

    /** DBA가 이 보고서에서 고를 수 있는 결정인지. 후보 있음: HOLD·REJECT·APPROVE, 후보 없음: HOLD·NO_ACTION·START_TUNING */
    public boolean allowedFor(boolean hasCandidate) {
        if (result == null) {
            return false;
        }
        return this == HOLD || noCandidate != hasCandidate;
    }
}
