package com.dbdbdeep.domain.pipeline.service;

import com.dbdbdeep.domain.analysis.event.AnalysisSubmittedEvent;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import com.dbdbdeep.domain.pipeline.entity.StageStatus;
import com.dbdbdeep.global.config.AsyncConfig;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.TaskExecutor;
import org.springframework.core.task.TaskRejectedException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.TransactionTemplate;

/** 분석 저장이 커밋된 뒤 분석 전용 스레드 풀에서 파이프라인을 시작한다 */
@Component
public class AnalysisPipelineLauncher {

    private static final Logger log = LoggerFactory.getLogger(AnalysisPipelineLauncher.class);

    private final AnalysisPipeline pipeline;
    private final TaskExecutor executor;
    private final AnalysisRequestRepository requestRepository;
    private final StageRecorder recorder;
    private final TransactionTemplate tx;

    /** 의존성 주입 */
    public AnalysisPipelineLauncher(AnalysisPipeline pipeline,
                                    @Qualifier(AsyncConfig.ANALYSIS_EXECUTOR) TaskExecutor executor,
                                    AnalysisRequestRepository requestRepository,
                                    StageRecorder recorder,
                                    PlatformTransactionManager transactionManager) {
        this.pipeline = pipeline;
        this.executor = executor;
        this.requestRepository = requestRepository;
        this.recorder = recorder;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** 커밋 뒤 실행(커밋 전에 시작하면 다른 스레드에서 분석이 보이지 않음). 대기열이 가득 차면 실패 처리 */
    @TransactionalEventListener
    public void onSubmitted(AnalysisSubmittedEvent event) {
        try {
            executor.execute(() -> pipeline.run(event.analysisId(), event.connectionId(), event.estimatedPlanJson()));
        } catch (TaskRejectedException e) {
            log.warn("분석 대기열이 가득 차 시작하지 못함: analysisId={}", event.analysisId());
            String message = "분석 요청이 많아 시작하지 못했습니다. 잠시 후 다시 시도하세요.";
            tx.executeWithoutResult(s -> requestRepository.findById(event.analysisId()).ifPresent(r -> r.fail(message)));
            recorder.record(event.analysisId(), AnalysisStage.INPUT_RECEIVED, StageStatus.FAILED, message);
        }
    }
}
