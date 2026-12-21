package com.dbdbdeep.domain.report.service;

import com.dbdbdeep.domain.analysis.dto.RewriteCandidates;
import com.dbdbdeep.domain.analysis.dto.RewriteView;
import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotFoundException;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.auth.entity.Employee;
import com.dbdbdeep.domain.auth.entity.EmployeeRole;
import com.dbdbdeep.domain.auth.repository.EmployeeRepository;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.notification.entity.NotificationKind;
import com.dbdbdeep.domain.notification.service.NotificationService;
import com.dbdbdeep.domain.report.dto.ReportDecisionRequest;
import com.dbdbdeep.domain.report.dto.ReportDecisionView;
import com.dbdbdeep.domain.report.dto.ReportDetailResponse;
import com.dbdbdeep.domain.report.dto.ReportExportResponse;
import com.dbdbdeep.domain.report.dto.ReportListItem;
import com.dbdbdeep.domain.report.dto.ReportListResponse;
import com.dbdbdeep.domain.report.dto.ReportKind;
import com.dbdbdeep.domain.report.dto.ReportMeta;
import com.dbdbdeep.domain.report.dto.SelectedCandidate;
import com.dbdbdeep.domain.report.dto.ReportPerson;
import com.dbdbdeep.domain.report.entity.AnalysisReport;
import com.dbdbdeep.domain.report.entity.DecisionChoice;
import com.dbdbdeep.domain.report.entity.ReportDecision;
import com.dbdbdeep.domain.report.entity.ReportStatus;
import com.dbdbdeep.domain.report.exception.ReportNotFoundException;
import com.dbdbdeep.domain.report.exception.ReportReviewException;
import com.dbdbdeep.domain.report.repository.AnalysisReportRepository;
import com.dbdbdeep.domain.report.repository.ReportDecisionRepository;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import com.dbdbdeep.global.sql.SqlMasker;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * 보고서 화면(#91): 목록·상세·내보내기·DBA 요청·요청 취소·DBA 결정.
 *
 * <p>보고서 본문은 REPORT 단계에서 자동으로 만들어지고, 개발자가 "보고서로 내보내기"를 해야 화면 목록에 나온다.
 * 진단 1건 = 보고서 1건이다. 운영 진단(incident) 보고서는 내보내기·요청 없이 바로 DBA 받은 함에 들어간다(튜닝 대기, #121).
 *
 * <p>알림(#108): 개발자의 검토 요청·요청 취소는 DBA 전원에게, DBA 결정은 요청한 개발자에게 간다.
 * 알림에는 SQL을 넣지 않으므로 SQL 첫 줄일 수 있는 보고서 제목 대신 표시 번호만 쓴다.
 *
 * <p>권한: 개발자는 자기가 내보낸 보고서, DBA는 요청된 보고서와 자기 보고서를 연다.
 * 내보내기 전 보고서는 분석을 만든 본인과 DBA만 연다. 그 밖은 404(REPORT_NOT_FOUND)로 숨긴다.
 * DBA 여러 명이 같은 요청을 보면 먼저 저장한 결정만 성공한다(나중 것은 409 REPORT_NOT_WAITING).
 */
@Service
public class ReportReviewService {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final DateTimeFormatter DISPLAY_DAY = DateTimeFormatter.ofPattern("MMdd");
    /** 제목을 적지 않은 보고서 이름에 쓰는 날짜(`261210`) */
    private static final DateTimeFormatter UNNAMED_DAY = DateTimeFormatter.ofPattern("yyMMdd");
    private static final Set<ReportStatus> OPEN = EnumSet.of(ReportStatus.DRAFT, ReportStatus.PENDING,
            ReportStatus.TUNING_REQUESTED);
    private static final int TITLE_MAX = 200;

    private final AnalysisReportRepository reports;
    private final ReportDecisionRepository decisions;
    private final AnalysisRequestRepository analyses;
    private final EmployeeRepository employees;
    private final DbConnectionRepository connections;
    private final com.dbdbdeep.domain.incident.repository.IncidentRepository incidents;
    private final ReportService reportService;
    private final TargetDbProperties targetDb;
    private final JdbcTemplate appDb;
    private final TransactionTemplate tx;
    private final NotificationService notifications;
    /** 요청한 DBA 본인도 결정할 수 있는지(#114). DBA가 한 명뿐인 환경에서만 켠다 */
    private final boolean allowSelfDecision;

    public ReportReviewService(AnalysisReportRepository reports, ReportDecisionRepository decisions,
                               AnalysisRequestRepository analyses, EmployeeRepository employees,
                               DbConnectionRepository connections, ReportService reportService,
                               TargetDbProperties targetDb, JdbcTemplate appDb,
                               org.springframework.transaction.PlatformTransactionManager transactionManager,
                               NotificationService notifications,
                               com.dbdbdeep.domain.incident.repository.IncidentRepository incidents,
                               @org.springframework.beans.factory.annotation.Value("${report.allow-self-decision:false}")
                               boolean allowSelfDecision) {
        this.notifications = notifications;
        this.incidents = incidents;
        this.allowSelfDecision = allowSelfDecision;
        this.reports = reports;
        this.decisions = decisions;
        this.analyses = analyses;
        this.employees = employees;
        this.connections = connections;
        this.reportService = reportService;
        this.targetDb = targetDb;
        this.appDb = appDb;
        this.tx = new TransactionTemplate(transactionManager);
    }

    // ---- 목록 ------------------------------------------------------------------------------------

    /** 목록 조건 */
    public record ListQuery(String scope, Set<ReportStatus> statuses, String q, Instant updatedSince, String sort,
                            int page, int size) {
    }

    public ReportListResponse list(String viewer, ListQuery query) {
        boolean inbox = "inbox".equals(query.scope());
        if (inbox && !isDba(viewer)) {
            throw ReportReviewException.forbidden("요청받은 보고서는 DBA만 볼 수 있습니다.");
        }
        // 상태 필터를 뺀 조건(탭 숫자와 목록이 함께 쓴다)
        List<Object> args = new ArrayList<>();
        StringBuilder where = new StringBuilder(" where r.exported_at is not null");
        if (inbox) {
            // 본인이 올린 보고서는 다른 DBA가 결정한다(decide 참고). 내가 처리할 수 없는 줄을
            // 결재함에 두면 탭 건수가 실제 할 일보다 많아진다. 그 보고서는 scope=mine에서 본다
            // exported_by는 null일 수 있다(장애 보고서 등). `<> ?`로 쓰면 그 줄까지 사라져서
            // null을 남기는 `is distinct from`을 쓴다
            where.append(" and r.status <> 'DRAFT' and r.exported_by is distinct from ?");
            args.add(viewer);
        } else {
            where.append(" and r.exported_by = ?");
            args.add(viewer);
        }
        if (query.q() != null && !query.q().isBlank()) {
            String like = "%" + query.q().strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            where.append(" and (r.title ilike ? or r.display_no ilike ? or e.name ilike ?)");
            args.add(like);
            args.add(like);
            args.add(like);
        }
        if (query.updatedSince() != null) {
            // 결정을 기다리는 보고서와 요청 전 보고서는 기간과 상관없이 포함
            where.append(" and (r.updated_at >= ? or r.status in ('DRAFT', 'PENDING', 'TUNING_REQUESTED'))");
            args.add(Timestamp.from(query.updatedSince()));
        }
        String from = " from analysis_report r left join employee e on e.employee_no = r.exported_by";

        Map<String, Long> counts = new LinkedHashMap<>();
        for (ReportStatus s : ReportStatus.values()) {
            counts.put(s.name(), 0L);
        }
        appDb.query("select r.status, count(*)" + from + where + " group by r.status",
                rs -> {
                    counts.put(rs.getString(1), rs.getLong(2));
                }, args.toArray());

        StringBuilder filtered = new StringBuilder(where);
        List<Object> filteredArgs = new ArrayList<>(args);
        if (query.statuses() != null && !query.statuses().isEmpty()) {
            filtered.append(" and r.status in (")
                    .append(query.statuses().stream().map(s -> "?").collect(Collectors.joining(", "))).append(")");
            query.statuses().forEach(s -> filteredArgs.add(s.name()));
        }
        Long total = appDb.queryForObject("select count(*)" + from + filtered, Long.class, filteredArgs.toArray());

        List<ReportListItem> items = List.of();
        if (query.size() > 0 && total != null && total > 0) {
            String order = sortRequested(query.sort(), inbox)
                    ? " order by r.requested_at desc nulls last, r.updated_at desc, r.report_id"
                    : " order by r.updated_at desc, r.report_id";
            filteredArgs.add(query.size());
            filteredArgs.add((long) query.page() * query.size());
            List<UUID> ids = appDb.queryForList("select r.report_id" + from + filtered + order + " limit ? offset ?",
                    UUID.class, filteredArgs.toArray());
            Map<UUID, AnalysisReport> byId = reports.findAllById(ids).stream()
                    .collect(Collectors.toMap(AnalysisReport::getReportId, Function.identity()));
            Map<String, Employee> people = people(byId.values().stream()
                    .flatMap(r -> java.util.stream.Stream.of(r.getExportedBy(), r.getDecidedBy())).toList());
            items = ids.stream().map(byId::get).filter(Objects::nonNull).map(r -> item(r, people)).toList();
        }
        return new ReportListResponse(items, counts, query.page(), query.size(), total == null ? 0 : total);
    }

    /** DBA 보기는 요청 시각 순, 개발자 보기는 최근 변경 순이 기본 */
    private static boolean sortRequested(String sort, boolean inbox) {
        if (sort == null || sort.isBlank()) {
            return inbox;
        }
        return sort.startsWith("requestedAt");
    }

    private ReportListItem item(AnalysisReport r, Map<String, Employee> people) {
        JsonNode report = reportService.reportFor(r, null);
        Facts f = Facts.of(report);
        return new ReportListItem(r.getReportId(), r.getDisplayNo(), r.getTitle(), r.getStatus(), f.entryType(),
                ReportKind.of(f.hasCandidate()),
                ReportPerson.of(r.getExportedBy(), people.get(r.getExportedBy())),
                ReportPerson.of(r.getDecidedBy(), people.get(r.getDecidedBy())),
                seoul(r.getExportedAt()), seoul(r.getRequestedAt()), seoul(r.getUpdatedAt()),
                f.hasCandidate(), f.verified(), f.caseId(), f.originalMs(), f.candidateMs(), reportService.candidateCount(r));
    }

    // ---- 상세 ------------------------------------------------------------------------------------

    public ReportDetailResponse detail(UUID reportId, String viewer) {
        AnalysisReport r = reports.findById(reportId).orElseThrow(ReportNotFoundException::new);
        if (!canView(r, viewer)) {
            throw new ReportNotFoundException();
        }
        return toDetail(r, viewer);
    }

    private boolean canView(AnalysisReport r, String viewer) {
        if (viewer == null) {
            return false;
        }
        boolean dba = isDba(viewer);
        if (r.exported()) {
            return viewer.equals(r.getExportedBy()) || dba && r.getStatus() != ReportStatus.DRAFT;
        }
        if (dba) {
            return true;
        }
        return r.getAnalysisId() != null
                && analyses.findById(r.getAnalysisId()).map(a -> viewer.equals(a.getRequestedBy())).orElse(false);
    }

    private ReportDetailResponse toDetail(AnalysisReport r, String viewer) {
        JsonNode report = reportService.reportFor(r, viewer);
        Facts f = Facts.of(report);
        List<ReportDecision> history = decisions.findByReportIdOrderByDecidedAtAscIdAsc(r.getReportId());
        List<String> who = new ArrayList<>(history.stream().map(ReportDecision::getActorNo).toList());
        who.add(r.getExportedBy());
        Map<String, Employee> people = people(who);

        Optional<AnalysisRequest> analysis = r.getAnalysisId() == null ? Optional.empty() : analyses.findById(r.getAnalysisId());
        ReportMeta meta = new ReportMeta(r.getReportId(), r.getDisplayNo(), r.getReportVersion(),
                r.getTitle() != null ? r.getTitle() : analysis.map(AnalysisRequest::getTitle).orElse(null),
                r.getStatus(), f.entryType(), ReportKind.of(f.hasCandidate()),
                ReportPerson.of(r.getExportedBy(), people.get(r.getExportedBy())),
                seoul(r.exported() ? r.getExportedAt() : r.getCreatedAt()), seoul(r.getRequestedAt()),
                seoul(r.getUpdatedAt() == null ? r.getCreatedAt() : r.getUpdatedAt()), r.getRequestMemo(),
                target(targetConnection(r, analysis)), r.getAnalysisId(),
                reportService.maskedFor(r, viewer));
        List<ReportDecisionView> views = history.stream().map(d -> new ReportDecisionView(
                ReportPerson.of(d.getActorNo(), people.get(d.getActorNo())), d.getChoice(), d.getComment(),
                d.getReportVersion(), d.getTargetHash(), seoul(d.getDecidedAt()), d.getCandidateId())).toList();
        boolean masked = reportService.maskedFor(r, viewer);
        var c = reportService.candidatesFor(r, report, masked);
        return new ReportDetailResponse(meta, report, views,
                reportService.caseDetail(report, masked), reportService.queriesFor(r, viewer),
                selected(r, masked), c.candidates(), c.baselineSummary(), c.baselineMaxQError());
    }

    /** 보고서 대상 연결: 분석이면 분석의 연결, 장애면 진단한 연결(#192, 자동 감지는 운영 연결). null이면 기본 대상 */
    private UUID targetConnection(AnalysisReport r, Optional<AnalysisRequest> analysis) {
        if (analysis.isPresent()) {
            return analysis.get().getConnectionId();
        }
        return r.getIncidentId() == null ? null
                : incidents.findById(r.getIncidentId())
                        .map(com.dbdbdeep.domain.incident.entity.Incident::getConnectionId).orElse(null);
    }

    private ReportMeta.Target target(UUID connectionId) {
        if (connectionId != null) {
            var c = connections.findById(connectionId).orElse(null);
            if (c != null) {
                return new ReportMeta.Target(c.getId(), c.getName(), majorVersion(c.getServerVersion()),
                        c.getEnvironment().name());
            }
        }
        return new ReportMeta.Target(null, "기본 대상 DB", null, targetDb.environment().name());
    }

    // ---- 내보내기 --------------------------------------------------------------------------------

    /** 내보내기 결과. created면 201 */
    public record Exported(ReportExportResponse body, boolean created) {
    }

    public Exported export(UUID analysisId, String title, String viewer) {
        AnalysisRequest analysis = analyses.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        if (analysis.getRequestedBy() != null && !analysis.getRequestedBy().equals(viewer)) {
            throw ReportReviewException.forbidden("본인이 요청한 분석만 보고서로 내보낼 수 있습니다.");
        }
        AnalysisReport current = reports.findFirstByAnalysisIdOrderByReportVersionDesc(analysisId)
                .orElseThrow(ReportReviewException::notReady);
        if (current.exported()) {
            return new Exported(new ReportExportResponse(current.getReportId(), current.getDisplayNo()), false);
        }
        // 보고서로 내보낼 때 입력한 제목 → 분석 SQL 창에서 입력한 제목(#163).
        // 둘 다 없으면 표시 번호를 뽑은 뒤 `261210_3`으로 짓는다(아래)
        String given = title != null && !title.isBlank() ? title.strip()
                : analysis.getTitle() != null && !analysis.getTitle().isBlank() ? analysis.getTitle().strip()
                : null;
        try {
            return tx.execute(s -> {
                // 표시 번호는 같은 날 내보낸 순서. 동시에 내보내도 겹치지 않게 잠근다
                appDb.queryForObject("select pg_advisory_xact_lock(hashtext('analysis_report.display_no'))", Object.class);
                AnalysisReport r = reports.findById(current.getReportId()).orElseThrow(ReportNotFoundException::new);
                if (r.exported()) {
                    return new Exported(new ReportExportResponse(r.getReportId(), r.getDisplayNo()), false);
                }
                Instant now = Instant.now();
                String displayNo = nextDisplayNo(now);
                r.export(given != null ? given : unnamedTitle(displayNo, now), displayNo, viewer, now);
                reports.saveAndFlush(r);
                return new Exported(new ReportExportResponse(r.getReportId(), r.getDisplayNo()), true);
            });
        } catch (ObjectOptimisticLockingFailureException e) {
            AnalysisReport r = reports.findById(current.getReportId()).orElseThrow(ReportNotFoundException::new);
            return new Exported(new ReportExportResponse(r.getReportId(), r.getDisplayNo()), false);
        }
    }

    /**
     * 제목을 적지 않고 내보낸 보고서 이름: `261210_3`.
     *
     * 표시 번호(`RPT-1210-003`)의 그날 순번을 그대로 쓴다. 같은 잠금 안에서 뽑은 값이라 동시에
     * 내보내도 겹치지 않는다. 전에는 SQL 첫 줄을 썼는데, 목록에서 서로 구분이 되지 않았다.
     */
    private static String unnamedTitle(String displayNo, Instant now) {
        int sequence = Integer.parseInt(displayNo.substring(displayNo.lastIndexOf('-') + 1));
        return UNNAMED_DAY.format(now.atZone(SEOUL)) + "_" + sequence;
    }

    private String nextDisplayNo(Instant now) {
        String prefix = "RPT-" + DISPLAY_DAY.format(now.atZone(SEOUL)) + "-";
        Integer last = appDb.queryForObject("""
                select coalesce(max(substring(display_no from 10)::int), 0)
                  from analysis_report where display_no like ?""", Integer.class, prefix + "%");
        return prefix + String.format("%03d", (last == null ? 0 : last) + 1);
    }

    // ---- 요청·취소·결정 --------------------------------------------------------------------------

    public ReportDetailResponse request(UUID reportId, String memo, String viewer) {
        return request(reportId, memo, null, viewer);
    }

    /** candidateId: 승인 대상으로 고를 후보(#160). 없으면 대표 후보. 분석과 후보의 관계는 서버가 Rewrite 결과에서 확인한다 */
    public ReportDetailResponse request(UUID reportId, String memo, String candidateId, String viewer) {
        ReportDetailResponse d = change(reportId, viewer, r -> {
            requireOwner(r, viewer);
            if (r.getStatus() != ReportStatus.DRAFT) {
                throw ReportReviewException.alreadyRequested();
            }
            JsonNode report = reportService.reportFor(r, null);
            Facts f = Facts.of(report);
            Selection selection = select(r, report, f, candidateId);
            Instant now = Instant.now();
            String note = memo == null ? null : memo.strip();
            r.request(selection != null, note, now, selection == null ? null : selection.id(),
                    selection == null ? null : selection.sql());
            return ReportDecision.of(r.getReportId(), viewer, DecisionChoice.REQUEST, note, r.getReportVersion(),
                    r.getApprovalTargetHash(), now);
        });
        String requestedLabel = d.meta().status() == ReportStatus.PENDING ? candidateLabel(d) : null;
        notifications.toDbas(NotificationKind.REPORT_REQUESTED, d.meta().displayNo() + " 검토 요청",
                name(viewer) + "님이 " + (d.meta().status() == ReportStatus.PENDING
                        ? (requestedLabel == null ? "" : requestedLabel + " ") + "개선안 승인" : "튜닝")
                        + "을 요청했습니다.", NotificationService.LINK_REPORT, reportId, viewer);
        return d;
    }

    public ReportDetailResponse cancel(UUID reportId, String viewer) {
        ReportDetailResponse d = change(reportId, viewer, r -> {
            requireOwner(r, viewer);
            if (r.getIncidentId() != null) {
                throw ReportReviewException.forbidden("장애 보고서는 요청을 취소할 수 없습니다.");
            }
            if (r.getStatus() == null || !r.getStatus().waiting()) {
                throw ReportReviewException.notWaiting();
            }
            Instant now = Instant.now();
            r.cancelRequest(now);
            return ReportDecision.of(r.getReportId(), viewer, DecisionChoice.CANCEL, null, r.getReportVersion(),
                    r.getApprovalTargetHash(), now);
        });
        notifications.toDbas(NotificationKind.REPORT_REQUEST_CANCELLED, d.meta().displayNo() + " 요청 취소",
                name(viewer) + "님이 검토 요청을 취소했습니다.", NotificationService.LINK_REPORT, reportId, viewer);
        return d;
    }

    public ReportDetailResponse decide(UUID reportId, ReportDecisionRequest body, String viewer) {
        if (!isDba(viewer)) {
            throw ReportReviewException.forbidden("DBA만 결정할 수 있습니다.");
        }
        ReportDetailResponse d = change(reportId, viewer, r -> {
            if (!r.exported() || r.getStatus() == ReportStatus.DRAFT) {
                // 요청 전 보고서는 DBA에게 보이지 않는다(본인 보고서 제외)
                if (!viewer.equals(r.getExportedBy())) {
                    throw new ReportNotFoundException();
                }
            }
            if (!allowSelfDecision && viewer.equals(r.getExportedBy())) {
                // 요청자와 승인자가 같으면 검토 없이 사례가 쌓인다. 화면이 아니라 서버에서 막는다(#114)
                throw ReportReviewException.forbidden("본인이 요청한 보고서는 다른 DBA가 결정합니다.");
            }
            if (r.getStatus() == null || !r.getStatus().waiting()) {
                throw ReportReviewException.notWaiting();
            }
            if (body.reportVersion() != r.getReportVersion()
                    || !Objects.equals(blankToNull(body.targetHash()), r.getApprovalTargetHash())) {
                throw ReportReviewException.stale();
            }
            boolean approvalRequest = r.getStatus() == ReportStatus.PENDING;
            DecisionChoice choice = body.choice();
            if (!choice.allowedFor(approvalRequest)) {
                throw ReportReviewException.invalid(approvalRequest
                        ? "승인 요청에서는 HOLD·REJECT·APPROVE 중에서 고를 수 있습니다."
                        : "튜닝 요청에서는 HOLD·NO_ACTION·START_TUNING 중에서 고를 수 있습니다.");
            }
            String chosen = blankToNull(body.candidateId());
            if (choice == DecisionChoice.APPROVE && chosen != null) {
                // DBA가 승인할 후보를 고른다(#260). 요청 때와 같은 규칙으로 확인하고(없는 후보 400, 미검증 409),
                // 승인 대상 기록을 그 후보와 결정 시점 SQL 사본으로 덮어쓴다
                JsonNode report = reportService.reportFor(r, null);
                Selection selection = select(r, report, Facts.of(report), chosen);
                r.chooseCandidate(selection.id(), selection.sql());
            } else if (choice == DecisionChoice.APPROVE && (r.getSelectedCandidateId() == null
                    || RewriteCandidates.PRIMARY.equals(r.getSelectedCandidateId()))) {
                Facts facts = Facts.of(reportService.reportFor(r, null));
                if (!facts.hasCandidate() || !facts.verified()) {
                    throw ReportReviewException.notVerified();
                }
            }
            String comment = blankToNull(body.comment());
            if (choice.commentRequired() && comment == null) {
                throw ReportReviewException.invalid("이 결정에는 코멘트를 입력해야 합니다.");
            }
            Instant now = Instant.now();
            r.decide(choice, viewer, now);
            return ReportDecision.of(r.getReportId(), viewer, choice, comment, r.getReportVersion(),
                    r.getApprovalTargetHash(), now, choice == DecisionChoice.APPROVE ? r.getSelectedCandidateId() : null);
        });
        // 요청한 개발자에게. 장애 보고서(system)처럼 직원이 아니면 보내지 않는다
        notifications.to(d.meta().requester() == null ? null : d.meta().requester().employeeNo(),
                NotificationKind.REPORT_DECIDED, d.meta().displayNo() + " " + decisionTitle(body.choice(), d),
                name(viewer) + "님이 결정했습니다." + (blankToNull(body.comment()) == null ? "" : " 코멘트를 확인하세요."),
                NotificationService.LINK_REPORT, reportId, viewer);
        return d;
    }

    /**
     * 장애 보고서를 내보내기·요청 없이 DBA 받은 함으로 넣는다(튜닝 대기, #121). 이미 들어갔으면 아무것도 하지 않는다.
     * 소유자는 장애 접수자(자동 감지는 system)이고, 접수자는 요청을 취소할 수 없다.
     *
     * @return 새로 넣었으면 true
     */
    public boolean deliverIncident(UUID reportId, String title, String owner) {
        Boolean delivered;
        try {
            delivered = tx.execute(s -> {
                appDb.queryForObject("select pg_advisory_xact_lock(hashtext('analysis_report.display_no'))", Object.class);
                AnalysisReport r = reports.findById(reportId).orElseThrow(ReportNotFoundException::new);
                if (r.exported()) {
                    return false;
                }
                Instant now = Instant.now();
                r.export(title == null || title.isBlank() ? "장애 진단" : cut(title.strip()), nextDisplayNo(now), owner, now);
                JsonNode report = reportService.reportFor(r, null);
                Facts f = Facts.of(report);
                // 장애 보고서는 자동 요청이라 검증된 대표 후보만 승인 대상으로 둔다
                Selection selection = f.hasCandidate() && f.verified() ? primary(r, report) : null;
                r.request(selection != null, null, now, selection == null ? null : selection.id(),
                        selection == null ? null : selection.sql());
                reports.saveAndFlush(r);
                decisions.save(ReportDecision.of(r.getReportId(), owner, DecisionChoice.REQUEST, null,
                        r.getReportVersion(), r.getApprovalTargetHash(), now));
                return true;
            });
        } catch (ObjectOptimisticLockingFailureException e) {
            return false;
        }
        if (Boolean.TRUE.equals(delivered)) {
            AnalysisReport r = reports.findById(reportId).orElseThrow(ReportNotFoundException::new);
            notifications.toDbas(NotificationKind.INCIDENT_REPORT_READY, r.getDisplayNo() + " 장애 진단 보고서",
                    "장애 진단이 끝나 받은 함에 들어왔습니다.", NotificationService.LINK_REPORT, reportId, null);
        }
        return Boolean.TRUE.equals(delivered);
    }

    private static String cut(String s) {
        return s.length() > TITLE_MAX ? s.substring(0, TITLE_MAX) : s;
    }

    private String name(String employeeNo) {
        return employees.findByEmployeeNo(employeeNo).map(Employee::getName).orElse(employeeNo);
    }

    /** 결정 알림 제목 끝. 승인은 승인한 후보 이름을 붙인다("후보 B 승인") */
    static String decisionTitle(DecisionChoice c, ReportDetailResponse d) {
        String label = c == DecisionChoice.APPROVE ? candidateLabel(d) : null;
        return label == null ? choiceLabel(c) : label + " " + choiceLabel(c);
    }

    /**
     * 승인 대상 후보의 화면 이름(#260). 후보 ID가 아니라 상세 {@code candidates[]} 순서대로 A, B, C라서
     * 화면에 보이는 이름과 같다. 승인 대상이 없거나 목록에 없으면 null
     */
    static String candidateLabel(ReportDetailResponse d) {
        if (d.selectedCandidate() == null || d.candidates() == null) {
            return null;
        }
        String id = d.selectedCandidate().candidateId();
        for (int i = 0; i < d.candidates().size() && i < 26; i++) {
            if (Objects.equals(d.candidates().get(i).candidateId(), id)) {
                return "후보 " + (char) ('A' + i);
            }
        }
        return null;
    }

    static String choiceLabel(DecisionChoice c) {
        return switch (c) {
            case APPROVE -> "승인";
            case REJECT -> "반려";
            case HOLD -> "보류";
            case NO_ACTION -> "조치 불필요";
            case START_TUNING -> "튜닝 시작";
            default -> c.name();
        };
    }

    /** 상태를 바꾸고 이력을 쌓은 뒤 바뀐 상세를 돌려준다. 동시에 바뀌었으면 409 REPORT_NOT_WAITING */
    private ReportDetailResponse change(UUID reportId, String viewer, Function<AnalysisReport, ReportDecision> action) {
        try {
            tx.executeWithoutResult(s -> {
                AnalysisReport r = reports.findById(reportId).orElseThrow(ReportNotFoundException::new);
                if (!canView(r, viewer)) {
                    throw new ReportNotFoundException();
                }
                ReportDecision d = action.apply(r);
                reports.saveAndFlush(r);
                decisions.save(d);
            });
        } catch (ObjectOptimisticLockingFailureException e) {
            throw ReportReviewException.notWaiting();
        }
        return toDetail(reports.findById(reportId).orElseThrow(ReportNotFoundException::new), viewer);
    }

    private static void requireOwner(AnalysisReport r, String viewer) {
        if (!r.exported() || !viewer.equals(r.getExportedBy())) {
            throw ReportReviewException.forbidden("보고서를 내보낸 본인만 요청하거나 취소할 수 있습니다.");
        }
    }

    // ---- 공통 ------------------------------------------------------------------------------------

    private boolean isDba(String employeeNo) {
        return employeeNo != null && employees.findByEmployeeNo(employeeNo)
                .map(e -> e.getRole() == EmployeeRole.DBA).orElse(false);
    }

    private Map<String, Employee> people(List<String> employeeNos) {
        Map<String, Employee> found = new LinkedHashMap<>();
        employeeNos.stream().filter(Objects::nonNull).distinct()
                .forEach(no -> employees.findByEmployeeNo(no).ifPresent(e -> found.put(no, e)));
        return found;
    }

    static String majorVersion(String serverVersion) {
        if (serverVersion == null || serverVersion.isBlank()) {
            return null;
        }
        String head = serverVersion.strip().split("[ .]", 2)[0];
        return head.chars().allMatch(Character::isDigit) ? head : null;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }

    private static OffsetDateTime seoul(Instant instant) {
        return instant == null ? null : OffsetDateTime.ofInstant(instant, SEOUL);
    }

    /** 승인 대상 후보 ID와 그 SQL(요청 시점 사본) */
    record Selection(String id, String sql) {
    }

    /**
     * 승인 요청의 후보를 고른다(#160). 후보가 없는 보고서는 null(candidateId를 주면 400).
     * 대표 후보는 지금처럼 보고서의 approval_target.verified로, 다른 후보는 Rewrite 결과의 그 후보 검증으로 판단한다
     */
    private Selection select(AnalysisReport r, JsonNode report, Facts f, String candidateId) {
        boolean asked = candidateId != null && !candidateId.isBlank();
        if (!f.hasCandidate()) {
            if (asked) {
                throw ReportReviewException.invalid("후보가 없는 보고서에는 candidateId를 줄 수 없습니다.");
            }
            return null;
        }
        String id = RewriteCandidates.normalize(candidateId);
        if (RewriteCandidates.PRIMARY.equals(id)) {
            if (!f.verified()) {
                if (!asked) {
                    // 후보를 고르지 않고 보고서째 요청하면(#260) 대표 후보가 검증되지 않았어도
                    // 검증을 통과한 다른 후보가 있으면 그 후보로 승인 대기에 넣는다
                    return RewriteCandidates.of(reportService.rewriteResult(r)).stream()
                            .filter(e -> !RewriteCandidates.PRIMARY.equals(e.id()) && e.verified())
                            .findFirst().map(e -> new Selection(e.id(), e.sql())).orElse(null);
                }
                throw ReportReviewException.notVerified();
            }
            return primary(r, report);
        }
        RewriteCandidates.Entry entry = RewriteCandidates.find(reportService.rewriteResult(r), id)
                .orElseThrow(() -> ReportReviewException.invalid("이 보고서의 후보가 아닌 candidateId입니다: " + id));
        if (!entry.verified()) {
            throw ReportReviewException.notVerified();
        }
        return new Selection(entry.id(), entry.sql());
    }

    /** 대표 후보. Rewrite 결과가 없으면(과거 보고서) 가리지 않은 보고서 본문의 후보 SQL을 쓴다 */
    private Selection primary(AnalysisReport r, JsonNode report) {
        String sql = RewriteCandidates.find(reportService.rewriteResult(r), RewriteCandidates.PRIMARY)
                .map(RewriteCandidates.Entry::sql)
                .orElseGet(() -> {
                    JsonNode s = reportService.rawReport(r).path("rewrite").path("candidate").path("sql");
                    return s.isString() ? s.stringValue() : null;
                });
        return new Selection(RewriteCandidates.PRIMARY, sql);
    }

    /** 상세의 selectedCandidate. SQL은 요청 시점 사본, 사례·검증·성능은 Rewrite 결과의 그 후보 */
    private SelectedCandidate selected(AnalysisReport r, boolean masked) {
        if (r.getSelectedCandidateId() == null) {
            return null;
        }
        Optional<RewriteCandidates.Entry> entry = RewriteCandidates.find(reportService.rewriteResult(r),
                r.getSelectedCandidateId());
        String sql = r.getSelectedCandidateSql();
        RewriteView.Verification verification = entry.map(RewriteCandidates.Entry::verification)
                .filter(JsonNode::isObject).map(v -> {
                    String reason = v.path("reason").isString() ? v.path("reason").stringValue() : null;
                    String method = v.path("method").isString() ? v.path("method").stringValue() : null;
                    String level = "result_comparison".equals(method) ? "result_compared"
                            : method == null || "not_run".equals(method) ? "not_run" : "proven";
                    return new RewriteView.Verification(level, Facts.text(v.path("semantics")), method,
                            masked ? SqlMasker.message(reason) : reason);
                }).orElse(null);
        RewriteView.Performance performance = entry.map(RewriteCandidates.Entry::verification)
                .filter(JsonNode::isObject)
                .map(v -> new RewriteView.Performance(Facts.text(v.path("performance")), Facts.number(v.path("original_ms")),
                        Facts.number(v.path("candidate_ms"))))
                .orElse(null);
        return new SelectedCandidate(r.getSelectedCandidateId(), entry.map(RewriteCandidates.Entry::caseId).orElse(null),
                sql == null ? null : masked ? SqlMasker.sql(sql) : sql, verification, performance);
    }

    /** 목록·요청 판단에 쓰는 원문 값. 서버가 원문에서 꺼내 준다 */
    record Facts(String entryType, boolean hasCandidate, boolean verified, String caseId, Double originalMs,
                 Double candidateMs) {

        static Facts of(JsonNode report) {
            JsonNode candidate = report.path("rewrite").path("candidate");
            boolean hasCandidate = candidate.isObject();
            return new Facts(text(report.path("entry").path("type")), hasCandidate,
                    report.path("approval_target").path("verified").asBoolean(false),
                    hasCandidate ? text(candidate.path("case_id")) : null,
                    number(report.path("performance").path("original_ms")),
                    number(report.path("performance").path("candidate_ms")));
        }

        private static String text(JsonNode n) {
            return n.isMissingNode() || n.isNull() ? null : n.asString();
        }

        private static Double number(JsonNode n) {
            return n.isNumber() ? n.asDouble() : null;
        }
    }
}
