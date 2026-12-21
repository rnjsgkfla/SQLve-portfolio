package com.dbdbdeep.domain.analysis.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.event.AnalysisSubmittedEvent;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotFoundException;
import com.dbdbdeep.domain.analysis.exception.AnalysisQueueFullException;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.pipeline.dto.StageEvent;
import com.dbdbdeep.domain.pipeline.repository.AnalysisStageLogRepository;
import com.dbdbdeep.domain.pipeline.sse.AnalysisEventHub;
import com.dbdbdeep.domain.targetdb.dto.ExplainMode;
import com.dbdbdeep.domain.targetdb.dto.PlanResult;
import com.dbdbdeep.domain.targetdb.service.TargetDbPlanService;
import com.dbdbdeep.global.config.AsyncConfig;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import com.dbdbdeep.global.sql.SqlMasker;
import java.util.UUID;
import java.util.function.UnaryOperator;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 분석 접수와 진행 상황 구독 */
@Service
public class AnalysisService {

    private final TargetDbPlanService planService;
    private final TargetDataSourceRegistry dataSources;
    private final AnalysisRequestRepository requestRepository;
    private final AnalysisStageLogRepository stageLogRepository;
    private final AnalysisEventHub hub;
    private final SqlDisplayMasking masking;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;
    private final ThreadPoolTaskExecutor executor;
    /** 서비스 id → 스테이징 연결(#183). 단위 테스트처럼 직접 만들면 없으므로 그대로 쓴다 */
    private com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver serviceConnections;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setServiceConnections(com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver serviceConnections) {
        this.serviceConnections = serviceConnections;
    }

    /** 의존성 주입 */
    public AnalysisService(TargetDbPlanService planService,
                           TargetDataSourceRegistry dataSources,
                           AnalysisRequestRepository requestRepository,
                           AnalysisStageLogRepository stageLogRepository,
                           AnalysisEventHub hub,
                           ApplicationEventPublisher events,
                           PlatformTransactionManager transactionManager,
                           @Qualifier(AsyncConfig.ANALYSIS_EXECUTOR) ThreadPoolTaskExecutor executor,
                           SqlDisplayMasking masking) {
        this.masking = masking;
        this.planService = planService;
        this.dataSources = dataSources;
        this.requestRepository = requestRepository;
        this.stageLogRepository = stageLogRepository;
        this.hub = hub;
        this.events = events;
        this.tx = new TransactionTemplate(transactionManager);
        this.executor = executor;
    }

    /**
     * 분석 접수: 안전 검사 + 예상 실행계획을 먼저 받아 문법·테이블 오류는 바로 400으로 돌려준다.
     * 통과하면 PENDING으로 저장하고, 커밋 뒤 파이프라인이 비동기로 시작한다.
     */
    public UUID submit(String sql, UUID connectionId) {
        return submit(sql, connectionId, null);
    }

    /** 개선 방향(intent, 선택)까지 받아 접수 */
    public UUID submit(String sql, UUID connectionId, String intent) {
        return submit(sql, connectionId, intent, null);
    }

    /** 요청자(사번)까지 받아 접수 */
    public UUID submit(String sql, UUID connectionId, String intent, String requestedBy) {
        return submit(sql, connectionId, intent, requestedBy, false);
    }

    /** sqlMasked면 응답(상세·실행계획·보고서)에서 SQL 상수를 가린다. 대시보드·ERD의 sqlRef로 만든 분석이다(#69) */
    public UUID submit(String sql, UUID connectionId, String intent, String requestedBy, boolean sqlMasked) {
        return submit(sql, connectionId, intent, null, requestedBy, sqlMasked);
    }

    /** 보고서 제목(title, 선택, #163)까지 받아 접수 */
    public UUID submit(String sql, UUID requestedId, String intent, String title, String requestedBy, boolean sqlMasked) {
        ensureCapacity();
        // 서비스 id를 받으면 스테이징 연결로 바꾼다(#183). 연결 id는 그대로
        UUID connectionId = serviceConnections == null ? requestedId : serviceConnections.forAnalysis(requestedId);
        // 없는 연결 404, 마스터 키 없음 503
        DataSource target = dataSources.resolve(connectionId);
        // 실행하지 않는 EXPLAIN이라 빠르다. 앱 DB 트랜잭션 밖에서 호출한다.
        PlanResult estimated = planService.explain(target, sql, ExplainMode.ESTIMATED);
        return tx.execute(s -> {
            AnalysisRequest saved = requestRepository.save(AnalysisRequest.create(connectionId, sql, intent, requestedBy, sqlMasked).titled(title));
            events.publishEvent(new AnalysisSubmittedEvent(saved.getId(), connectionId, estimated.planJson()));
            return saved.getId();
        });
    }

    /**
     * 스레드와 대기열이 모두 차 있으면 저장 전에 429로 거절한다.
     * 동시 요청이 겹치면 통과할 수 있어, 커밋 뒤 실행 거절(TaskRejectedException)은 런처가 FAILED로 처리한다.
     */
    private void ensureCapacity() {
        int busy = executor.getActiveCount() + executor.getQueueSize();
        if (busy >= executor.getMaxPoolSize() + executor.getQueueCapacity()) {
            throw new AnalysisQueueFullException();
        }
    }

    /**
     * 진행 상황 SSE 구독. 지난 단계 로그를 먼저 보내고, lastEventId가 있으면 그 뒤만 보낸다.
     * 상세와 같은 규칙으로 sqlRef 분석이거나 본인 분석이 아니면 메시지의 인용 값을 가린다(#69). 본인 확인 없는 구독은 두지 않는다
     */
    public SseEmitter subscribe(UUID analysisId, String lastEventId, String viewer) {
        AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        UnaryOperator<StageEvent> view = masking.applies(request.maskedFor(viewer))
                ? e -> e.withMessage(SqlMasker.message(e.message()))
                : UnaryOperator.identity();
        return hub.subscribe(analysisId, () -> stageLogRepository.findByAnalysisIdOrderBySeq(analysisId).stream()
                .map(StageEvent::from)
                .toList(), lastEventId, view);
    }
}
