package com.dbdbdeep.domain.pipeline.service;

import com.dbdbdeep.domain.pipeline.dto.StageEvent;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStageLog;
import com.dbdbdeep.domain.pipeline.entity.StageStatus;
import com.dbdbdeep.domain.pipeline.repository.AnalysisStageLogRepository;
import com.dbdbdeep.domain.pipeline.sse.AnalysisEventHub;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 단계 로그를 짧은 트랜잭션으로 저장하고, 커밋 뒤 SSE 이벤트를 발행한다 */
@Component
public class StageRecorder {

    private final AnalysisStageLogRepository repository;
    private final AnalysisEventHub hub;
    private final TransactionTemplate tx;

    /** 앱 DB 트랜잭션 관리자 사용 */
    public StageRecorder(AnalysisStageLogRepository repository, AnalysisEventHub hub,
                         PlatformTransactionManager transactionManager) {
        this.repository = repository;
        this.hub = hub;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** 단계 시작 (STARTED) */
    public void start(UUID analysisId, AnalysisStage stage) {
        AnalysisStageLog saved = tx.execute(s -> repository.save(AnalysisStageLog.start(analysisId, stage)));
        hub.publish(StageEvent.from(saved));
    }

    /** 시작한 단계를 끝냄 (DONE·FAILED·SKIPPED) */
    public void finish(UUID analysisId, AnalysisStage stage, StageStatus status, String message) {
        AnalysisStageLog saved = tx.execute(s -> {
            AnalysisStageLog log = repository.findByAnalysisIdAndStage(analysisId, stage)
                    .orElseGet(() -> AnalysisStageLog.start(analysisId, stage));
            log.finish(status, message);
            return repository.save(log);
        });
        hub.publish(StageEvent.from(saved));
    }

    /** 시작 없이 바로 끝난 단계 기록 (건너뛴 단계, 완료 단계) */
    public void record(UUID analysisId, AnalysisStage stage, StageStatus status, String message) {
        finish(analysisId, stage, status, message);
    }
}
