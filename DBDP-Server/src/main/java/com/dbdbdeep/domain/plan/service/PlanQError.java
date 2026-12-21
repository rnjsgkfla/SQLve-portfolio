package com.dbdbdeep.domain.plan.service;

import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanView;

/**
 * 실측 계획의 최대 행 수 추정 오차(q-error, #260).
 *
 * <p>분석 화면(DBDP-Client analysisAdapter.planMaxQError)과 같은 규칙이다. 노드마다 1회 기준 실제 행 수
 * (actualRows / loops)와 예상 행 수(planRows)를 각각 1 이상으로 올린 뒤 큰 값 / 작은 값을 구하고, 그중 가장 큰 값을 쓴다.
 * 실측 행 수가 있는 노드가 없으면(예상 계획) null.
 */
public final class PlanQError {

    private PlanQError() {
    }

    public static Double max(PlanView plan) {
        return plan == null || plan.root() == null ? null : max(plan.root());
    }

    private static Double max(PlanNode node) {
        Double best = of(node);
        if (node.children() != null) {
            for (PlanNode child : node.children()) {
                Double c = max(child);
                if (c != null && (best == null || c > best)) {
                    best = c;
                }
            }
        }
        return best;
    }

    static Double of(PlanNode node) {
        if (node.actualRows() == null || node.planRows() == null) {
            return null;
        }
        double actual = Math.max(node.actualRows() / (double) Math.max(node.loops() == null ? 1 : node.loops(), 1), 1);
        double estimated = Math.max(node.planRows(), 1);
        return Math.max(actual, estimated) / Math.min(actual, estimated);
    }
}
