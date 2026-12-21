package com.dbdbdeep.domain.analysis.dto;

import com.dbdbdeep.global.sql.SqlMasker;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.JsonNode;

/**
 * 분석 파이프라인이 검증 단계에서 부른 Rewrite 결과 요약(#128).
 * 원문은 보고서 단계 입력(report-input)에 있다. 화면에 필요한 값만 옮기고 오류 본문·바인딩 값은 내리지 않는다.
 */
@Schema(description = "Rewrite 결과 요약. 보고서 단계에 도달하기 전이면 분석 상세의 rewrite가 null")
public record RewriteView(
        @Schema(description = "not_required(재작성 대상 아님) · running · blocked(SQL·바인딩 미관측) · failed(호출 실패) · "
                + "candidate_ready · candidate_unverified · report_only(후보 없음)")
        String status,
        @Schema(description = "Rewrite 사유 코드. 후보 있음 APPLICABLE_CASE, 승인 사례 없음 NO_RELEVANT_CASE, "
                + "사례가 있으나 적용 조건 불충족 CASE_NOT_APPLICABLE, 근거 부족 INSUFFICIENT_EVIDENCE 등. Rewrite 결과가 없으면 null")
        String reasonCode,
        @Schema(description = "blocked·failed일 때의 코드(rewrite_error_code). 아니면 null") String errorCode,
        @Schema(description = "재작성 후보. 없으면 null") Candidate candidate,
        @Schema(description = "후보의 의미 검증. 후보가 없거나 검증하지 않았으면 null") Verification verification,
        @Schema(description = "후보의 성능 비교. 후보가 없으면 null") Performance performance,
        @Schema(description = "검증을 통과한 후보와 각 후보의 검증 근거. 후보 ID(candidateId) 순서이고 첫 번째가 대표 후보(candidate)다. "
                + "candidate_ready가 아니면 빈 목록") List<VerifiedCandidate> candidates
) {

    @Schema(description = "재작성 후보")
    public record Candidate(
            @Schema(description = "후보 ID(#160). 백엔드가 정하며 대표 후보는 \"1\". 실행계획 조회·승인 요청에 그대로 쓴다")
            String candidateId,
            @Schema(description = "참고한 승인 사례 ID") String caseId,
            @Schema(description = "후보 SQL. 분석 SQL을 가렸으면 후보도 가린다") String sql,
            @Schema(description = "바꾼 이유") String reason,
            @Schema(description = "그 사례의 검색 유사도(0~1). 모르면 null") Double retrievalScore,
            @Schema(description = "백엔드가 이 후보를 실측한 요약값(PlanSummary, #150·#160). 원본 measuredSummary와 같은 형식. "
                    + "운영 연결·장애 중·결과 불일치 후보이거나 실측에 실패하면 null",
                    implementation = com.dbdbdeep.domain.plan.dto.PlanSummary.class) JsonNode measuredSummary,
            @Schema(description = "이 후보의 실측 실행계획이 있는지. true면 plan?kind=candidate_measured&candidateId=로 조회") boolean planAvailable
    ) {
    }

    @Schema(description = "검증을 통과한 재작성 후보와 해당 후보의 검증·성능 비교")
    public record VerifiedCandidate(
            @Schema(description = "재작성 후보(후보 ID·후보별 백엔드 실측 요약값 포함)") Candidate proposal,
            @Schema(description = "이 후보의 의미 검증 결과") Verification verification,
            @Schema(description = "Rewrite 에이전트가 전달한 이 후보의 성능 비교") Performance performance
    ) {
    }

    @Schema(description = "의미 검증")
    public record Verification(
            @Schema(description = "not_run · result_compared · proven") String level,
            @Schema(description = "passed · failed · unknown") String semantics,
            @Schema(description = "rule_proof · formal_proof · result_comparison · not_run") String method,
            @Schema(description = "검증 설명") String reason
    ) {
    }

    @Schema(description = "성능 비교")
    public record Performance(
            @Schema(description = "not_run · estimated_only · measured") String status,
            @Schema(description = "원본 실측 시간(ms). measured가 아니면 null") Double originalMs,
            @Schema(description = "후보 실측 시간(ms). measured가 아니면 null") Double candidateMs
    ) {
    }

    /** 보고서 단계 입력(packet)에서 만든다. masked면 SQL과 문장의 상수를 가린다 */
    public static RewriteView from(JsonNode packet, boolean masked) {
        return from(packet, masked, (JsonNode) null);
    }

    /** candidateSummary: 백엔드가 실측해 저장한 대표 후보 요약값(없으면 null) */
    public static RewriteView from(JsonNode packet, boolean masked, JsonNode candidateSummary) {
        return from(packet, masked, id -> RewriteCandidates.PRIMARY.equals(id) ? candidateSummary : null);
    }

    /** summaries: 후보 ID → 백엔드가 실측해 저장한 그 후보의 요약값(없으면 null, #160) */
    public static RewriteView from(JsonNode packet, boolean masked, java.util.function.Function<String, JsonNode> summaries) {
        JsonNode result = packet.path("rewrite_result");
        boolean hasResult = result.isObject();
        // packet의 rewrite_status를 우선한다. 백엔드가 호출 결과를 받으면 rewrite_result.status를 그대로 옮겨 적고,
        // 호출 전후의 running · not_required · blocked · failed는 rewrite_result 없이 이 값으로만 남기 때문이다
        String status = text(packet.path("rewrite_status"));
        if (status == null && hasResult) {
            status = text(result.path("status"));
        }
        if (status == null) {
            return null;
        }
        if (!hasResult) {
            return new RewriteView(status, null, text(packet.path("rewrite_error_code")), null, null, null, List.of());
        }
        JsonNode assessments = result.path("assessments");
        JsonNode primaryProposal = result.path("candidate");
        Candidate candidate = candidate(RewriteCandidates.PRIMARY, primaryProposal, assessments, masked,
                summaries.apply(RewriteCandidates.PRIMARY));
        JsonNode handoff = result.path("report_handoff");
        JsonNode checked = result.path("verification");
        Verification verification = null;
        Performance performance = null;
        if (candidate != null) {
            String level = text(result.path("verification_level"));
            if (checked.isObject() || (level != null && !"not_run".equals(level))) {
                verification = verification(checked, level, masked);
            }
            JsonNode perf = handoff.path("performance");
            if (perf.isObject()) {
                performance = new Performance(text(perf.path("status")), number(perf.path("original_ms")),
                        number(perf.path("candidate_ms")));
            } else if (checked.isObject()) {
                performance = performance(checked);
            }
        }
        List<VerifiedCandidate> candidates = new ArrayList<>();
        if ("candidate_ready".equals(status) && result.path("candidates").isArray()) {
            for (RewriteCandidates.Entry entry : RewriteCandidates.of(result)) {
                if (!entry.verified()) {
                    continue;
                }
                JsonNode proof = entry.verification();
                String level = "result_comparison".equals(text(proof.path("method"))) ? "result_compared" : "proven";
                candidates.add(new VerifiedCandidate(
                        candidate(entry.id(), entry.proposal(), assessments, masked, summaries.apply(entry.id())),
                        verification(proof, level, masked), performance(proof)));
            }
        }
        return new RewriteView(status, text(result.path("reason_code")), text(packet.path("rewrite_error_code")),
                candidate, verification, performance, List.copyOf(candidates));
    }

    private static Candidate candidate(String id, JsonNode proposal, JsonNode assessments, boolean masked,
                                       JsonNode measuredSummary) {
        String sql = text(proposal.path("sql"));
        if (sql == null) {
            return null;
        }
        String caseId = text(proposal.path("case_id"));
        Double score = null;
        for (JsonNode assessment : assessments) {
            if (caseId != null && caseId.equals(text(assessment.path("case_id")))) {
                score = number(assessment.path("retrieval_score"));
            }
        }
        String reason = text(proposal.path("reason"));
        return new Candidate(id, caseId, masked ? SqlMasker.sql(sql) : sql,
                masked ? SqlMasker.message(reason) : reason, score, measuredSummary, measuredSummary != null);
    }

    private static Verification verification(JsonNode checked, String level, boolean masked) {
        String reason = text(checked.path("reason"));
        return new Verification(level, text(checked.path("semantics")), text(checked.path("method")),
                masked ? SqlMasker.message(reason) : reason);
    }

    private static Performance performance(JsonNode checked) {
        return new Performance(text(checked.path("performance")), number(checked.path("original_ms")),
                number(checked.path("candidate_ms")));
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.stringValue() : null;
    }

    private static Double number(JsonNode node) {
        return node.isNumber() ? node.doubleValue() : null;
    }
}
