package com.dbdbdeep.domain.plan.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.Set;

/** 변환 결과: 노드 트리와 요약값 */
@Schema(description = "실행계획 트리와 요약값. 프론트 사용법은 docs/frontend-api-guide.md")
public record PlanView(
        @Schema(description = "루트 노드. children으로 중첩") PlanNode root,
        @Schema(description = "요약값") PlanSummary summary) {

    /** 노드가 읽는 테이블 이름(위에서부터 처음 나온 순서, 중복 제거). CTE·함수 스캔처럼 테이블이 없는 노드는 제외 */
    public Set<String> relationNames() {
        Set<String> names = new LinkedHashSet<>();
        Deque<PlanNode> stack = new ArrayDeque<>();
        stack.push(root);
        while (!stack.isEmpty()) {
            PlanNode node = stack.pop();
            if (node.relationName() != null) {
                names.add(node.relationName());
            }
            for (int i = node.children().size() - 1; i >= 0; i--) {
                stack.push(node.children().get(i));
            }
        }
        return names;
    }
}
