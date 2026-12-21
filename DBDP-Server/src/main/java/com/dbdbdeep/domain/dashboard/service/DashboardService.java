package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.analysis.service.SqlRefStore;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.LockWait;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.SlowQuery;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.Stat;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Blocked;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Idle;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Running;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.stereotype.Service;

/** 대시보드 지표. 카드·슬로우 쿼리·락은 부를 때마다 대상 DB에서 읽고, 24시간 추이는 1분마다 저장한 카운터로 만든다 */
@Service
public class DashboardService {

    static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final int SLOW_LIMIT = 3;

    private final CurrentSessionReader sessions;
    private final LoadSampleStore samples;
    private final QuerySampleStore querySamples;
    private final DbConnectionRepository connections;
    private final SqlRefStore sqlRefs;
    private final SqlDisplayMasking masking;

    public DashboardService(CurrentSessionReader sessions, LoadSampleStore samples,
                            QuerySampleStore querySamples, DbConnectionRepository connections, SqlRefStore sqlRefs,
                            SqlDisplayMasking masking) {
        this.masking = masking;
        this.sessions = sessions;
        this.samples = samples;
        this.querySamples = querySamples;
        this.connections = connections;
        this.sqlRefs = sqlRefs;
    }

    public DashboardOverview overview(UUID connectionId) {
        if (!connections.existsById(connectionId)) {
            throw new ConnectionNotFoundException();
        }
        CurrentSessions now = sessions.read(connectionId);
        Instant at = Instant.now();
        // 첫 분의 변화량을 구하려면 그 앞 점이 하나 더 필요하다
        List<LoadSample> loads = samples.since(connectionId, LoadTrend.startFor(at).minus(LoadSample.MAX_GAP));
        LoadTrend trend = LoadTrend.of(loads, at);
        SpikeCauses spikes = new SpikeCauses(trend, (from, to) -> querySamples.between(connectionId, from, to));
        return new DashboardOverview(now.database(), OffsetDateTime.now(SEOUL), "최근 24시간",
                stats(now, ended(loads)),
                trend.responseTime(spikes.responseSpikes()), trend.traffic(spikes.trafficSpikes()),
                slowQueries(now.slow(), sql -> sqlRefs.issue(connectionId, sql), q -> q == null ? "" : masking.sql(q)), lockWaits(now.blocked()), spikes.causes());
    }

    static List<Stat> stats(CurrentSessions now) {
        return stats(now, SessionEnds.NONE);
    }

    /** 이어지는 표본끼리의 증가분만 더한다. 재시작·통계 초기화 구간은 건너뛴다 */
    static SessionEnds ended(List<LoadSample> loads) {
        SessionEnds sum = SessionEnds.NONE;
        for (int i = 1; i < loads.size(); i++) {
            if (loads.get(i).continues(loads.get(i - 1))) {
                sum = sum.plus(loads.get(i).ends().since(loads.get(i - 1).ends()));
            }
        }
        return sum;
    }

    /** 오류 카드: 시간 초과는 로그 없이 셀 수 없어 데드락·비정상 세션 종료로 대신한다(#85 ②) */
    static Stat errors(SessionEnds e) {
        Map<String, Long> parts = new LinkedHashMap<>();
        parts.put("데드락", e.deadlocks());
        parts.put("오류 종료", e.fatal());
        parts.put("강제 종료", e.killed());
        parts.put("연결 끊김", e.abandoned());
        String note = parts.entrySet().stream().filter(p -> p.getValue() > 0)
                .sorted(Map.Entry.<String, Long>comparingByValue().reversed())
                .map(p -> p.getKey() + " " + p.getValue()).reduce((a, b) -> a + ", " + b).orElse("없음");
        return new Stat("오류", String.valueOf(e.total()), "건 / 24h", note);
    }

    static List<Stat> stats(CurrentSessions now, SessionEnds ended) {
        Map<Integer, Blocked> waiters = new LinkedHashMap<>();
        now.blocked().forEach(b -> waiters.putIfAbsent(b.pid(), b));
        String lockNote = waiters.values().stream().max(Comparator.comparingDouble(Blocked::waitSeconds))
                .map(b -> "최장 대기 " + DashboardFormat.duration(b.waitSeconds())).orElse("대기 없음");
        Idle oldest = now.idle().isEmpty() ? null : now.idle().getFirst();
        return List.of(
                errors(ended),
                new Stat("락 대기 세션", String.valueOf(waiters.size()), "세션", lockNote),
                new Stat("방치된 트랜잭션", String.valueOf(now.idle().size()), "개", oldest == null ? "없음"
                        : "최장 " + DashboardFormat.duration(oldest.seconds()) + ", " + oldest.user()),
                new Stat("슬로우 쿼리", String.valueOf(now.slow().size()), "건", "기준 1 s 이상, 지금 실행 중"));
    }

    /** @param refs 분석할 수 있는 원문의 참조를 발급한다. 원문은 프론트 전환 동안만 sql 필드에 함께 내린다(#69) */
    static List<SlowQuery> slowQueries(List<Running> slow, Function<String, String> refs) {
        return slowQueries(slow, refs, DashboardFormat::mask);
    }

    /** @param mask 화면에 보여 줄 문장. 화면 가리기를 끄면 원문 그대로(#135) */
    static List<SlowQuery> slowQueries(List<Running> slow, Function<String, String> refs, Function<String, String> mask) {
        return slow.stream().sorted(Comparator.comparingDouble(Running::seconds).reversed()).limit(SLOW_LIMIT)
                .map(r -> {
                    String masked = mask.apply(r.query());
                    String sql = analyzable(r) ? r.query() : null;
                    return new SlowQuery(r.pid(), r.user(), r.app(), cause(r.waitEventType()), DashboardFormat.duration(r.seconds()),
                            DashboardFormat.oneLine(masked), null, sql, masked, sql == null ? null : refs.apply(sql));
                })
                .toList();
    }

    /**
     * 락을 쥔 세션을 먼저, 그다음 기다리는 세션. 같은 세션이 여러 테이블을 막으면 테이블마다 한 줄.
     * WAITING의 blockedBy로 대기 사슬을 잇고, 아무도 기다리지 않는 HOLDING을 근본 원인(root)으로 표시한다(#106).
     */
    static List<LockWait> lockWaits(List<Blocked> blocked) {
        record Holding(int pid, String table) {
        }
        Map<Holding, List<Blocked>> byHolder = new LinkedHashMap<>();
        Map<Integer, Set<Integer>> blockersOf = new LinkedHashMap<>();
        blocked.forEach(b -> {
            byHolder.computeIfAbsent(new Holding(b.blockerPid(), b.table()), k -> new ArrayList<>()).add(b);
            blockersOf.computeIfAbsent(b.pid(), k -> new TreeSet<>()).add(b.blockerPid());
        });
        List<LockWait> result = new ArrayList<>();
        byHolder.forEach((holding, waiting) -> {
            Blocked first = waiting.getFirst();
            result.add(new LockWait(holding.pid(), LockWait.Kind.HOLDING,
                    first.blockerUser() == null ? "-" : first.blockerUser(), first.blockerApp(), holding.table(),
                    "세션 " + waiting.size() + "개 대기시킴", DashboardFormat.duration(first.blockerSeconds()),
                    List.of(), !blockersOf.containsKey(holding.pid()), first.blockerState()));
        });
        Set<Integer> seen = new LinkedHashSet<>();
        for (Blocked b : blocked) {
            if (seen.add(b.pid())) {
                result.add(new LockWait(b.pid(), LockWait.Kind.WAITING, b.user(), b.app(), b.table(),
                        b.blockerPid() + " 대기 중", DashboardFormat.duration(b.waitSeconds()),
                        List.copyOf(blockersOf.get(b.pid())), false, b.state()));
            }
        }
        return result;
    }

    /** 기다리는 이벤트로 원인을 나눈다. 기다리지 않으면 CPU를 쓰는 중이다 */
    private static String cause(String waitEventType) {
        if (waitEventType == null) {
            return "CPU";
        }
        return switch (waitEventType) {
            case "IO" -> "I/O";
            case "Lock", "LWLock" -> "락";
            default -> null;
        };
    }

    /** SQL 분석은 조회문만 받는다. 잘린 원문은 문법 오류가 나므로 넘기지 않는다 */
    private static boolean analyzable(Running r) {
        if (r.maintenance() || r.truncated() || r.query() == null) {
            return false;
        }
        String head = r.query().stripLeading().toLowerCase(java.util.Locale.ROOT);
        return head.startsWith("select") || head.startsWith("with");
    }
}
