package com.dbdbdeep.domain.analysis.service;

import com.dbdbdeep.domain.ai.client.AiJobTracker;
import com.dbdbdeep.domain.analysis.entity.AnalysisAiJob;
import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotCancellableException;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotFoundException;
import com.dbdbdeep.domain.analysis.repository.AnalysisAiJobRepository;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * AI 에이전트 작업 기록과 취소 요청.
 * 취소 요청은 메모리에 둔다. 파이프라인이 같은 프로세스에서 돌고 replicas 1이라 충분하며, 재시작하면 진행 중 분석도 정리된다.
 */
@Slf4j
@Service
@Transactional
public class AnalysisAiJobService implements AiJobTracker {

    private final AnalysisAiJobRepository repository;
    private final AnalysisRequestRepository requestRepository;
    private final Set<UUID> cancelRequests = ConcurrentHashMap.newKeySet();

    public AnalysisAiJobService(AnalysisAiJobRepository repository, AnalysisRequestRepository requestRepository) {
        this.repository = repository;
        this.requestRepository = requestRepository;
    }

    @Override
    public void submitted(UUID analysisId, String agent, String externalId, String status, String targetId,
                          String environment) {
        repository.save(AnalysisAiJob.submitted(analysisId, agent, externalId, status, targetId, environment));
        log.info("AI 작업 접수: analysisId={}, agent={}, id={}", analysisId, agent, externalId);
    }

    @Override
    public void updated(UUID analysisId, String status, String errorCode, String resultJson) {
        repository.findById(analysisId).ifPresent(job -> job.update(status, errorCode, resultJson));
    }

    @Override
    @Transactional(readOnly = true)
    public boolean cancelRequested(UUID analysisId) {
        return cancelRequests.contains(analysisId);
    }

    /**
     * 사용자 취소 요청. 진행 중(PENDING·RUNNING)인 분석만 받는다.
     * 파이프라인이 다음 단계 경계나 AI 결과 대기 중에 확인해 멈춘다(실측 EXPLAIN ANALYZE 도중이면 그 단계가 끝난 뒤).
     */
    @Transactional(readOnly = true)
    public void requestCancel(UUID analysisId) {
        AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        if (!request.isActive()) {
            throw new AnalysisNotCancellableException();
        }
        cancelRequests.add(analysisId);
        log.info("분석 취소 요청: analysisId={}", analysisId);
    }

    /** 분석이 끝나면 요청을 지운다 */
    public void clearCancel(UUID analysisId) {
        cancelRequests.remove(analysisId);
    }
}
