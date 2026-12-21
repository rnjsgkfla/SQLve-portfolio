package com.dbdbdeep.domain.pipeline.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.entity.AnalysisStatus;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.pipeline.entity.StageStatus;
import com.dbdbdeep.domain.pipeline.repository.AnalysisStageLogRepository;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 앱이 시작될 때 이전 실행에서 끝나지 못한 분석(PENDING·RUNNING)을 FAILED로 정리한다 */
@Component
public class StaleAnalysisCleaner {

    private static final Logger log = LoggerFactory.getLogger(StaleAnalysisCleaner.class);
    static final String MESSAGE = "서버가 재시작되어 분석이 중단되었습니다.";

    private final AnalysisRequestRepository requestRepository;
    private final AnalysisStageLogRepository stageLogRepository;
    private final TransactionTemplate tx;

    /** 의존성 주입 */
    public StaleAnalysisCleaner(AnalysisRequestRepository requestRepository,
                                AnalysisStageLogRepository stageLogRepository,
                                PlatformTransactionManager transactionManager) {
        this.requestRepository = requestRepository;
        this.stageLogRepository = stageLogRepository;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** 앱 준비 완료 시 1회 실행 */
    @EventListener(ApplicationReadyEvent.class)
    public void onReady() {
        cleanUp();
    }

    /** 중단된 분석과 STARTED로 남은 단계를 FAILED로 바꾸고 정리한 건수 반환 */
    public int cleanUp() {
        Integer count = tx.execute(s -> cleanUpInTx());
        return count == null ? 0 : count;
    }

    /** cleanUp의 트랜잭션 본문 */
    private int cleanUpInTx() {
        List<AnalysisRequest> stale = new ArrayList<>(requestRepository.findByStatus(AnalysisStatus.RUNNING));
        stale.addAll(requestRepository.findByStatus(AnalysisStatus.PENDING));
        for (AnalysisRequest request : stale) {
            request.fail(MESSAGE);
            stageLogRepository.findByAnalysisIdOrderBySeq(request.getId()).stream()
                    .filter(l -> l.getStatus() == StageStatus.STARTED)
                    .forEach(l -> l.finish(StageStatus.FAILED, MESSAGE));
        }
        if (!stale.isEmpty()) {
            log.warn("중단된 분석 {}건을 FAILED로 정리했습니다", stale.size());
        }
        return stale.size();
    }
}
