package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dashboard.dto.SessionSnapshotView;
import com.dbdbdeep.domain.dashboard.exception.InvalidRangeException;
import com.dbdbdeep.domain.dashboard.exception.SessionSnapshotNotFoundException;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Running;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.stereotype.Service;

/** 튄 구간 시점의 활성 세션(#178): 저장한 1분 스냅샷을 대시보드 표 모양으로 */
@Service
public class SessionSnapshotService {

    /** 1분마다 저장하므로 ±90초면 한 점은 들어온다 */
    static final Duration WINDOW = Duration.ofSeconds(90);

    private final SessionSnapshotStore store;
    private final DbConnectionRepository connections;

    public SessionSnapshotService(SessionSnapshotStore store, DbConnectionRepository connections) {
        this.store = store;
        this.connections = connections;
    }

    public SessionSnapshotView at(UUID connectionId, Instant at) {
        if (!connections.existsById(connectionId)) {
            throw new ConnectionNotFoundException();
        }
        if (at.isAfter(Instant.now().plus(WINDOW))) {
            throw new InvalidRangeException("at은 지금보다 늦을 수 없습니다.");
        }
        SessionSnapshotStore.Snapshot snap = store.nearest(connectionId, at, WINDOW)
                .orElseThrow(SessionSnapshotNotFoundException::new);
        CurrentSessions s = snap.sessions();
        // 지난 문장은 분석으로 넘기지 않는다: 잘린 것으로 표시해 sql·sqlRef를 비운다
        List<Running> slow = s.slow().stream().map(r -> new Running(r.pid(), r.user(), r.app(), r.maintenance(),
                r.waitEventType(), r.seconds(), r.query(), true)).toList();
        return new SessionSnapshotView(at.atZone(DashboardService.SEOUL).toOffsetDateTime(),
                snap.sampledAt().atZone(DashboardService.SEOUL).toOffsetDateTime(),
                DashboardService.slowQueries(slow, sql -> null, q -> q == null ? "" : q),
                DashboardService.lockWaits(s.blocked()), s.idle().size());
    }
}
