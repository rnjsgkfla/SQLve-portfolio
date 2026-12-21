package com.dbdbdeep.domain.analysis.dto;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Rewrite 결과의 후보를 후보 ID와 함께 읽는다(#160).
 *
 * <p>후보 ID는 백엔드가 정한다: {@code candidates[]} 순서대로 "1", "2", "3". 대표 후보({@code candidate})는
 * 에이전트가 {@code candidates[0]}과 같게 보내므로 항상 "1"이다. 목록이 없는 응답(단일 후보, 과거 분석)은 대표 후보를 "1"로 본다.
 * case_id는 ID로 쓰지 않는다(두 후보가 같은 사례에서 나올 수 있다).
 */
public final class RewriteCandidates {

    /** 대표 후보 ID. 후보 ID를 주지 않은 요청은 이 후보로 본다 */
    public static final String PRIMARY = "1";
    private static final Set<String> PROOF_METHODS = Set.of("result_comparison", "formal_proof", "rule_proof");

    private RewriteCandidates() {
    }

    /** 후보 하나. proposal은 {case_id, sql, reason}, verification은 그 후보의 검증 근거(없으면 MissingNode) */
    public record Entry(String id, JsonNode proposal, JsonNode verification) {

        public String sql() {
            return text(proposal.path("sql"));
        }

        public String caseId() {
            return text(proposal.path("case_id"));
        }

        /** 결과가 원본과 같다고 검증됨(결과 비교·증명). 승인 대상으로 고를 수 있는 후보 */
        public boolean verified() {
            return "passed".equals(text(verification.path("semantics")))
                    && PROOF_METHODS.contains(text(verification.path("method")));
        }

        /** 결과 비교에서 원본과 다르다고 나옴. 실측하지 않는다(#150) */
        public boolean resultDiffers() {
            return "failed".equals(text(verification.path("semantics")));
        }
    }

    /** SQL이 있는 후보만, 후보 ID 순서대로 */
    public static List<Entry> of(JsonNode rewriteResult) {
        List<Entry> entries = new ArrayList<>();
        JsonNode list = rewriteResult.path("candidates");
        if (list.isArray() && !list.isEmpty()) {
            int i = 0;
            for (JsonNode item : list) {
                i++;
                String id = text(item.path("candidate_id"));
                Entry entry = new Entry(id == null ? String.valueOf(i) : id, item.path("proposal"), item.path("verification"));
                if (entry.sql() != null) {
                    entries.add(entry);
                }
            }
            return entries;
        }
        Entry primary = new Entry(PRIMARY, rewriteResult.path("candidate"), rewriteResult.path("verification"));
        if (primary.sql() != null) {
            entries.add(primary);
        }
        return entries;
    }

    public static Optional<Entry> find(JsonNode rewriteResult, String candidateId) {
        String id = normalize(candidateId);
        return of(rewriteResult).stream().filter(e -> e.id().equals(id)).findFirst();
    }

    /** 없거나 빈 값이면 대표 후보 */
    public static String normalize(String candidateId) {
        return candidateId == null || candidateId.isBlank() ? PRIMARY : candidateId.strip();
    }

    /** Rewrite 결과를 저장하기 전에 candidates[]에 candidate_id를 붙인다(이미 있으면 그대로) */
    public static void assignIds(JsonNode rewriteResult) {
        JsonNode list = rewriteResult.path("candidates");
        if (!list.isArray()) {
            return;
        }
        int i = 0;
        for (JsonNode item : list) {
            i++;
            if (item instanceof ObjectNode o && !o.has("candidate_id")) {
                o.put("candidate_id", String.valueOf(i));
            }
        }
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.stringValue() : null;
    }
}
