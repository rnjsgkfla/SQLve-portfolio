package com.dbdbdeep.domain.ai.client;

import com.dbdbdeep.domain.ai.dto.AiDiagnoseRequest;
import com.dbdbdeep.domain.ai.dto.AiDiagnosis;
import com.dbdbdeep.domain.ai.dto.AiSignal;
import com.dbdbdeep.domain.ai.dto.AiVerification;
import com.dbdbdeep.domain.ai.dto.AiVerifyRequest;
import com.dbdbdeep.domain.ai.dto.VerificationStatus;
import com.dbdbdeep.domain.ai.dto.Verdict;
import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.plan.dto.PlanWarning;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * AI 서버 없이 화면과 파이프라인을 확인하기 위한 고정 규칙 구현.
 * FIX: SLA 초과 또는 DISK_SORT·SEQ_SCAN_LARGE, NORMAL: 그 밖(가벼운 경고는 근거로만 남김)
 */
@Component
@ConditionalOnProperty(name = "ai.mode", havingValue = "stub", matchIfMissing = true)
public class StubAiClient implements AiClient {

    /** 하나만 있어도 FIX로 보는 경고 */
    private static final Set<PlanWarning> FIX_WARNINGS = Set.of(PlanWarning.DISK_SORT, PlanWarning.SEQ_SCAN_LARGE);

    /** SLA 초과 근거 코드 */
    public static final String SLA_EXCEEDED = "SLA_EXCEEDED";

    /** 경고가 붙은 노드와 SLA로 판정 */
    @Override
    public AiDiagnosis diagnose(AiDiagnoseRequest request) {
        PlanView plan = request.primaryPlan();
        if (plan == null) {
            throw new IllegalArgumentException("실행계획이 없습니다");
        }
        List<AiSignal> signals = new ArrayList<>();

        Double executionMs = plan.summary().executionTimeMs();
        long slaMs = request.serviceProfile().slaMs();
        boolean slaExceeded = executionMs != null && executionMs > slaMs;
        if (slaExceeded) {
            signals.add(new AiSignal(SLA_EXCEEDED, null, null,
                    "실행 시간 %.1fms가 기준 %dms를 넘었습니다".formatted(executionMs, slaMs)));
        }

        boolean fixWarning = false;
        for (PlanNode node : flatten(plan.root())) {
            for (PlanWarning w : node.warnings()) {
                signals.add(new AiSignal(w.name(), node.id(), node.relationName(), detail(w, node)));
                fixWarning |= FIX_WARNINGS.contains(w);
            }
        }

        Verdict verdict = slaExceeded || fixWarning ? Verdict.FIX : Verdict.NORMAL;
        return new AiDiagnosis(verdict, reason(verdict, signals.size()), List.copyOf(signals));
    }

    /** 1-A는 검증하지 않음 */
    @Override
    public AiVerification verify(AiVerifyRequest request) {
        return new AiVerification(VerificationStatus.SKIPPED, "1-A에서는 개선안을 검증하지 않습니다(stub)", null);
    }

    /** 판정별 이유 문장 */
    private String reason(Verdict verdict, int signalCount) {
        return switch (verdict) {
            case FIX -> "개선이 필요한 지점이 있습니다. 근거 %d개를 확인하세요. (stub 판정)".formatted(signalCount);
            case NORMAL -> signalCount > 0
                    ? "수정할 문제는 없습니다. 참고할 경고 %d개가 있습니다. (stub 판정)".formatted(signalCount)
                    : "실행계획에서 문제 신호를 찾지 못했습니다. (stub 판정)";
            // stub은 2분류만 낸다
            case OPS_ACTION, NEEDS_REVIEW -> throw new IllegalStateException("stub 판정에 없는 값: " + verdict);
        };
    }

    /** 경고별 설명 문장 */
    private String detail(PlanWarning w, PlanNode n) {
        String target = n.relationName() != null ? n.relationName() + " " : "";
        return switch (w) {
            case DISK_SORT -> target + n.nodeType() + "가 디스크 정렬(" + n.sortMethod() + ")을 사용합니다";
            case HASH_MULTI_BATCH -> "해시 테이블이 " + n.hashBatches() + "개 배치로 나뉘었습니다";
            case TEMP_IO -> target + n.nodeType() + "가 임시 파일을 읽고 씁니다";
            case ROW_ESTIMATE_OFF -> target + n.nodeType() + "의 실제/예상 행 수 비율이 " + n.rowEstimateRatio() + "입니다";
            case SEQ_SCAN_LARGE -> target + "전체를 순차 스캔합니다";
            case ROWS_REMOVED_HIGH -> target + n.nodeType() + "가 필터로 " + n.rowsRemovedByFilter() + "행을 버렸습니다";
            case WORKERS_NOT_LAUNCHED -> "병렬 Worker " + n.workersPlanned() + "개 중 " + n.workersLaunched() + "개만 실행됐습니다";
        };
    }

    /** 전위 순회 목록 */
    private List<PlanNode> flatten(PlanNode root) {
        List<PlanNode> out = new ArrayList<>();
        collect(root, out);
        return out;
    }

    /** flatten 재귀 */
    private void collect(PlanNode n, List<PlanNode> out) {
        out.add(n);
        n.children().forEach(c -> collect(c, out));
    }
}
