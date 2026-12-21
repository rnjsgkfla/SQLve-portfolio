package com.dbdbdeep.domain.plan.service;

import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.global.sql.SqlMasker;
import java.util.List;

/** 실행계획 조건식의 상수를 가린다(#69). sqlRef로 만든 분석의 응답에 쓴다 */
public final class PlanMasking {

    private PlanMasking() {
    }

    public static PlanView mask(PlanView view) {
        return view == null ? null : new PlanView(mask(view.root()), view.summary());
    }

    static PlanNode mask(PlanNode node) {
        if (node == null) {
            return null;
        }
        return node.toBuilder()
                .filter(SqlMasker.sql(node.filter()))
                .indexCond(SqlMasker.sql(node.indexCond()))
                .recheckCond(SqlMasker.sql(node.recheckCond()))
                .hashCond(SqlMasker.sql(node.hashCond()))
                .mergeCond(SqlMasker.sql(node.mergeCond()))
                .joinFilter(SqlMasker.sql(node.joinFilter()))
                .sortKey(maskAll(node.sortKey()))
                .groupKey(maskAll(node.groupKey()))
                .children(node.children() == null ? null : node.children().stream().map(PlanMasking::mask).toList())
                .build();
    }

    private static List<String> maskAll(List<String> values) {
        return values == null ? null : values.stream().map(SqlMasker::sql).toList();
    }
}
