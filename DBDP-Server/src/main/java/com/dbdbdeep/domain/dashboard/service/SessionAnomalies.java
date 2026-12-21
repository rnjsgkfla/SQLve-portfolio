package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.LockWait;
import com.dbdbdeep.domain.incident.detect.DetectionRule;
import com.dbdbdeep.domain.incident.detect.Firing;
import com.dbdbdeep.domain.incident.detect.IncidentDetectionProperties;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * 대상 DB 현재 세션 → 걸린 규칙과 증거(#109). 대시보드와 같은 세션 조회(CurrentSessionReader)를 쓴다.
 * 증거의 SQL은 상수를 가린 문장만 남긴다.
 */
@Component
public class SessionAnomalies {

    private final CurrentSessionReader reader;

    public SessionAnomalies(CurrentSessionReader reader) {
        this.reader = reader;
    }

    /** 한 시점의 세션 상태 */
    public record Snapshot(List<Firing> firings, int slowQueries, Map<String, Object> evidence) {
    }

    public Snapshot read(UUID connectionId, IncidentDetectionProperties p, int slowStreak) {
        return evaluate(reader.read(connectionId), p, slowStreak);
    }

    /**
     * @param slowStreak 이번을 빼고 직전까지 슬로우 쿼리가 기준 이상이었던 연속 분 수
     */
    static Snapshot evaluate(CurrentSessions s, IncidentDetectionProperties p, int slowStreak) {
        List<Firing> out = new ArrayList<>();
        double lockWait = s.blocked().stream().mapToDouble(CurrentSessions.Blocked::waitSeconds).max().orElse(0);
        if (lockWait >= p.lockWaitSeconds()) {
            long waiting = s.blocked().stream().filter(b -> b.waitSeconds() >= p.lockWaitSeconds())
                    .map(CurrentSessions.Blocked::pid).distinct().count();
            String tables = s.blocked().stream().map(CurrentSessions.Blocked::table).filter(t -> !"-".equals(t))
                    .distinct().collect(Collectors.joining(", "));
            out.add(new Firing(DetectionRule.LOCK_WAIT, "critical",
                    "락을 %.0f초 이상 기다리는 세션 %d개%s".formatted(p.lockWaitSeconds(), waiting,
                            tables.isEmpty() ? "" : " (" + tables + ")"),
                    seconds(lockWait), null));
        }
        Set<Integer> holders = s.blocked().stream().map(CurrentSessions.Blocked::blockerPid).collect(Collectors.toSet());
        List<CurrentSessions.Idle> idle = s.idle().stream().filter(i -> i.seconds() >= p.idleSeconds()).toList();
        if (!idle.isEmpty()) {
            CurrentSessions.Idle longest = idle.getFirst();
            boolean holding = idle.stream().anyMatch(i -> holders.contains(i.pid()));
            out.add(new Firing(DetectionRule.IDLE_TRANSACTION, holding ? "critical" : "warning",
                    "트랜잭션을 연 채 %.0f초 이상 방치한 세션 %d개, 가장 긴 것 %s(%s)%s".formatted(p.idleSeconds(), idle.size(),
                            seconds(longest.seconds()), longest.user(), holding ? ", 다른 세션을 막고 있음" : ""),
                    seconds(longest.seconds()), null));
        }
        int slow = (int) s.slow().stream().filter(r -> !r.maintenance()).count();
        if (slow >= p.slowCount() && slowStreak + 1 >= p.sustainMinutes()) {
            out.add(new Firing(DetectionRule.SLOW_QUERIES, "warning",
                    "%.0f초 이상 실행 중인 쿼리가 %d분 동안 %d개 이상".formatted(CurrentSessionReader.SLOW_SECONDS,
                            p.sustainMinutes(), p.slowCount()),
                    String.valueOf(slow), null));
        }
        return new Snapshot(out, slow, evidence(s));
    }

    /** 감지 순간의 세션 증거. SQL은 상수를 가린다 */
    static Map<String, Object> evidence(CurrentSessions s) {
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("database", s.database());
        e.put("slow_queries", s.slow().stream().limit(20).map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("pid", r.pid());
            m.put("user", r.user());
            m.put("app", r.app());
            m.put("seconds", round(r.seconds()));
            m.put("wait_event_type", r.waitEventType());
            m.put("masked_sql", DashboardFormat.mask(r.query()));
            return m;
        }).toList());
        List<LockWait> locks = DashboardService.lockWaits(s.blocked());
        e.put("lock_waits", locks);
        e.put("idle_transactions", s.idle().stream().limit(20).map(i -> Map.of("pid", i.pid(), "user", i.user(),
                "seconds", round(i.seconds()))).toList());
        return e;
    }

    private static double round(double v) {
        return Math.round(v * 10) / 10.0;
    }

    private static String seconds(double v) {
        return String.format(Locale.ROOT, "%.0fs", v);
    }
}
