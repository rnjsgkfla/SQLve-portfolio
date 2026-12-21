package com.dbdbdeep.domain.pipeline.sse;

import com.dbdbdeep.domain.pipeline.dto.StageEvent;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * 분석별 SSE 구독자를 메모리에 들고 단계 이벤트를 보낸다. 서버 1대 기준이다.
 *
 * <p>순서 보장: 구독을 먼저 등록하고(이후 이벤트를 놓치지 않게) 지난 이벤트를 보낸다.
 * 지난 이벤트를 보내는 동안 들어온 실시간 이벤트는 모아 두었다가 뒤에 이어 보낸다.
 * 구독자마다 마지막으로 보낸 순서({@link StageEvent#order()})보다 앞선 이벤트는 버려 순서가 거꾸로 가지 않는다.
 */
@Component
public class AnalysisEventHub {

    private static final Logger log = LoggerFactory.getLogger(AnalysisEventHub.class);
    private static final String EVENT_NAME = "stage";

    private final Map<UUID, List<Subscriber>> subscribers = new ConcurrentHashMap<>();
    private final Supplier<SseEmitter> emitterFactory;

    /** 실측이 오래 걸려도 끊기지 않게 타임아웃 없는 SseEmitter 사용(heartbeat로 유지) */
    public AnalysisEventHub() {
        this(() -> new SseEmitter(0L));
    }

    /** 테스트에서 전송 내용을 가로챌 수 있게 생성 방식을 받는다 */
    AnalysisEventHub(Supplier<SseEmitter> emitterFactory) {
        this.emitterFactory = emitterFactory;
    }

    /** 처음부터 구독 */
    public SseEmitter subscribe(UUID analysisId, Supplier<List<StageEvent>> history) {
        return subscribe(analysisId, history, null);
    }

    /**
     * 구독 등록 → 지난 이벤트 전송 → 그사이 쌓인 실시간 이벤트 전송. 이미 끝난 분석이면 지난 이벤트만 보내고 닫는다.
     *
     * @param lastEventId 재연결 시 브라우저가 보낸 Last-Event-ID. 있으면 그 뒤 이벤트만 보낸다
     */
    public SseEmitter subscribe(UUID analysisId, Supplier<List<StageEvent>> history, String lastEventId) {
        return subscribe(analysisId, history, lastEventId, UnaryOperator.identity());
    }

    /**
     * 보는 사람에 맞춰 이벤트를 바꿔 보낸다(예: 본인 분석이 아니면 메시지의 인용 값을 가림, #69).
     *
     * @param view 보내기 직전에 이벤트마다 적용한다. 지난 이벤트와 실시간 이벤트 모두
     */
    public SseEmitter subscribe(UUID analysisId, Supplier<List<StageEvent>> history, String lastEventId,
                                UnaryOperator<StageEvent> view) {
        SseEmitter emitter = emitterFactory.get();
        Subscriber sub = new Subscriber(analysisId, emitter, StageEvent.orderOf(lastEventId), view);
        subscribers.computeIfAbsent(analysisId, k -> new CopyOnWriteArrayList<>()).add(sub);
        emitter.onCompletion(() -> remove(sub));
        emitter.onTimeout(() -> remove(sub));
        emitter.onError(e -> remove(sub));
        sub.replay(history.get());
        return emitter;
    }

    /** 새 이벤트를 해당 분석의 모든 구독자에게 전송 */
    public void publish(StageEvent event) {
        List<Subscriber> subs = subscribers.get(event.analysisId());
        if (subs == null) {
            return;
        }
        for (Subscriber sub : subs) {
            sub.offer(event);
        }
    }

    /** 15초마다 주석 이벤트로 연결 유지 */
    @Scheduled(fixedRate = 15_000, initialDelay = 15_000)
    public void heartbeat() {
        subscribers.values().forEach(list -> list.forEach(Subscriber::heartbeat));
    }

    /** 현재 구독자 수 (테스트용) */
    public int subscriberCount(UUID analysisId) {
        List<Subscriber> subs = subscribers.get(analysisId);
        return subs == null ? 0 : subs.size();
    }

    /** 구독자 제거. 분석의 구독자가 없으면 목록도 지운다 */
    private void remove(Subscriber sub) {
        subscribers.computeIfPresent(sub.analysisId, (k, list) -> {
            list.remove(sub);
            return list.isEmpty() ? null : list;
        });
    }

    /** 구독자 1명. 전송·순서 판단·버퍼를 한 번에 하도록 동기화한다 */
    private final class Subscriber {

        private static final Comparator<StageEvent> ORDER = Comparator.comparingInt(StageEvent::order);

        private final UUID analysisId;
        private final SseEmitter emitter;
        /** 지난 이벤트를 보내는 중에 들어온 실시간 이벤트 */
        private final List<StageEvent> pending = new ArrayList<>();
        private boolean replaying = true;
        /** 마지막으로 보낸(또는 클라이언트가 이미 받은) 순서 */
        private int lastOrder;
        private boolean closed;

        /** 이 구독자에게 보여 줄 형태 */
        private final UnaryOperator<StageEvent> view;

        Subscriber(UUID analysisId, SseEmitter emitter, int resumeOrder, UnaryOperator<StageEvent> view) {
            this.analysisId = analysisId;
            this.emitter = emitter;
            this.lastOrder = resumeOrder;
            this.view = view;
        }

        /** 지난 이벤트와 그사이 쌓인 실시간 이벤트를 순서대로 보낸 뒤 실시간 모드로 바꾼다 */
        synchronized void replay(List<StageEvent> history) {
            List<StageEvent> all = new ArrayList<>(history);
            all.addAll(pending);
            pending.clear();
            all.sort(ORDER);
            boolean finished = false;
            for (StageEvent event : all) {
                finished |= event.terminal();
                deliver(event);
            }
            replaying = false;
            // 재연결했는데 종료 이벤트까지 이미 받았으면 보낼 것이 없으므로 닫는다
            if (finished && !closed) {
                complete();
            }
        }

        /** 실시간 이벤트: 재전송 중이면 모아 두고, 아니면 바로 보낸다 */
        synchronized void offer(StageEvent event) {
            if (closed) {
                return;
            }
            if (replaying) {
                pending.add(event);
            } else {
                deliver(event);
            }
        }

        /** 이미 보낸 순서 이하(중복·늦은 STARTED)는 버린다. 종료 이벤트면 보내고 닫는다 */
        private void deliver(StageEvent event) {
            if (closed || event.order() <= lastOrder) {
                return;
            }
            try {
                emitter.send(SseEmitter.event().id(event.eventId()).name(EVENT_NAME).data(view.apply(event)));
            } catch (IOException | IllegalStateException e) {
                close(e);
                return;
            }
            lastOrder = event.order();
            if (event.terminal()) {
                complete();
            }
        }

        /** 연결 유지용 주석 전송 */
        synchronized void heartbeat() {
            if (closed) {
                return;
            }
            try {
                emitter.send(SseEmitter.event().comment("heartbeat"));
            } catch (IOException | IllegalStateException e) {
                close(e);
            }
        }

        private void complete() {
            closed = true;
            emitter.complete();
            remove(this);
        }

        /** 보내기 실패: 클라이언트가 끊긴 것으로 보고 정리 */
        private void close(Exception e) {
            closed = true;
            log.debug("SSE 전송 실패로 구독 해제: analysisId={}, cause={}", analysisId, e.getClass().getSimpleName());
            emitter.completeWithError(e);
            remove(this);
        }
    }
}
