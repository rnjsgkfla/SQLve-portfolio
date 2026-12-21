import type { components } from './schema'

type Schemas = components['schemas']

/**
 * 보고서 API 타입. 배포 백엔드의 `ReportDetailResponse`·`ReportListResponse`(src/api/schema.d.ts)와 같은 모양이다.
 *
 * OpenAPI 생성 타입은 `report`를 `JsonNode`로만 적어 화면이 읽는 필드를 여기 따로 적는다.
 *
 * 상세 응답은 세 덩어리다.
 * - `meta`: 백엔드가 채우는 값 (보고서 번호, 제목, 상태, 요청자 …). Report Builder 스키마에 없다
 * - `report`: AI팀 Report Builder v1.1 JSON 원본. 백엔드는 가공하지 않고 그대로 내려준다
 * - `decisions`: 요청·결정 이력
 */

/**
 * 보고서 상태. 재작성 후보가 있으면 승인 흐름, 없으면 튜닝 요청 흐름을 탄다.
 *
 * | 후보 | 흐름                                                                    |
 * | ---- | ----------------------------------------------------------------------- |
 * | 있음 | 요청 전(DRAFT) → 승인 대기(PENDING) → 보류 / 반려 / 승인                |
 * | 없음 | 요청 전(DRAFT) → 튜닝 대기(TUNING_REQUESTED) → 보류 / 조치 불필요 / 튜닝 시작 |
 */
export type ReportStatus =
  | 'DRAFT'
  | 'PENDING'
  | 'TUNING_REQUESTED'
  | 'HOLD'
  | 'REJECTED'
  | 'APPROVED'
  | 'NO_ACTION'
  | 'TUNING_STARTED'

/** DBA가 고르는 결정. 후보가 있으면 앞의 셋, 없으면 HOLD·NO_ACTION·START_TUNING */
export type ReportDecisionChoice = 'HOLD' | 'REJECT' | 'APPROVE' | 'NO_ACTION' | 'START_TUNING'

/**
 * 보고서 범위. 백엔드 목록 API의 `scope`와 같고, 화면 주소에도 `?scope=`로 남긴다.
 * - `mine`: 내가 내보낸 보고서. 요청자 입장(요청·요청 취소)
 * - `inbox`: 나에게 요청된 보고서(DBA만). 검토자 입장(승인·반려·보류)
 *
 * 역할(직무)과 범위는 다르다. DBA도 `mine`에서는 보고서를 만든 요청자다(#101).
 */
export type ReportScope = 'mine' | 'inbox'

/**
 * 보고서에 나오는 사람. 직원 정보가 없으면 `name`, `role`이 null이다.
 * - 자동 감지된 장애 보고서는 요청자가 직원이 아니라 `system`이다 (`employeeNo: 'system'`)
 * - 직원 정보가 지워진 요청자도 이름, 직무가 비어 온다
 *
 * 화면에 그릴 때는 `personName`, `personLabel`(`reportFormat.ts`)을 거친다(#138).
 */
export interface ReportPerson {
  name: string | null
  /** 직무 (예: BE 개발자, DBA) */
  role: string | null
  employeeNo: string
}

/** 백엔드가 채우는 보고서 정보 (Report Builder JSON 밖) */
export interface ReportMeta {
  /** 보고서 UUID. 상세 조회·요청·결정 API와 화면 주소에 쓴다. 화면에 보여 주지 않는다 */
  reportId: string
  /** 화면에 보이는 보고서 번호 (예: RPT-1124-015). 내보내기 전이면 null */
  displayNo: string | null
  reportVersion: number
  /** 보고서 제목. 보고서로 내보낼 때 정한 값(쿼리 이름으로 미리 채움), 비우면 SQL 첫 줄. 쿼리 이름은 LLM이 따로 붙인다 */
  title: string
  status: ReportStatus
  /** 보고서를 내보낸 사람. 내보내기 전(자동 생성만 된 보고서)이면 null (백엔드 스펙) */
  requester: ReportPerson | null
  /** 보고서를 만든 시각 (ISO-8601) */
  createdAt: string
  /** DBA에게 요청한 시각. 요청 전이면 null */
  requestedAt: string | null
  /** 상태가 마지막으로 바뀐 시각 */
  updatedAt: string
  target: {
    name: string
    /** PostgreSQL 버전 (예: 17) */
    serverVersion: string | null
    environment: 'STAGING' | 'PRODUCTION'
  }
  /** 보고서를 만든 SQL 분석. SQL 분석 화면으로 돌아갈 때 쓴다 */
  analysisId: string | null
  /** 요청할 때 남긴 메모 */
  requestMemo: string | null
  /** `report.entry.type` (query_check, incident …) */
  entryType?: string
  /** 보고서 SQL의 상수를 가렸는지 (sqlRef로 만든 분석이거나 본인 분석이 아님) */
  sqlMasked?: boolean
}

/** 요청·결정 이력 한 건 */
export interface ReportDecision {
  actor: ReportPerson
  /** REQUEST·CANCEL은 개발자의 요청과 요청 취소, 나머지는 DBA의 결정 */
  choice: ReportDecisionChoice | 'REQUEST' | 'CANCEL'
  comment: string | null
  reportVersion: number
  /** 결정한 후보의 해시. 후보가 없으면 null */
  targetHash: string | null
  decidedAt: string
  /** APPROVE에서 승인한 후보 ID (DBDP-Server #260). 그 밖의 결정과 예전 이력은 null */
  candidateId?: string | null
}

/** 목록 행. 보고서 JSON 전체가 아니라 목록에 필요한 요약만 받는다 */
export interface ReportListItem {
  /** 보고서 UUID. 상세로 갈 때 쓴다 */
  reportId: string
  /** 화면에 보이는 보고서 번호 (예: RPT-1124-015). 목록 번호 칸과 검색에 쓴다 */
  displayNo: string
  /** 보고서 제목. 보고서로 내보낼 때 정한 값(쿼리 이름으로 미리 채움), 비우면 SQL 첫 줄. 목록 「보고서 제목」 칸에 쓴다 */
  title: string
  status: ReportStatus
  /** 보고서를 내보낸 사람. 받은 함에는 늘 있지만 스키마상 비어 올 수 있다 */
  requester: ReportPerson | null
  /** 마지막으로 결정한 DBA. 결정 전이면 null */
  decidedBy: ReportPerson | null
  updatedAt: string
  /** DBA에게 요청한 시각. 요청 전이면 null */
  requestedAt: string | null
  hasCandidate: boolean
  /** `approval_target.verified`. 후보가 없으면 null */
  verified: boolean | null
  originalMs: number | null
  candidateMs: number | null
  caseId: string | null
  /** 검증을 통과한 개선 후보 수 (DBDP-Server #260, 상세 `candidates`의 길이). 예전 서버는 보내지 않는다 */
  candidateCount?: number
}

export interface ReportListResponse {
  items: ReportListItem[]
  /** 상태별 건수 (목록 위 탭). 같은 범위(scope) 안에서 상태 필터를 빼고 센다 */
  counts: Partial<Record<ReportStatus, number>>
  /** 페이지 정보. 화면은 아직 페이지를 나누지 않는다 */
  page?: number
  size?: number
  totalElements?: number
}

/** `POST /api/analyses/{analysisId}/report/export` 응답 */
export interface ReportExportResponse {
  reportId: string
  /** 화면에 보이는 보고서 번호 */
  displayNo: string
}

export interface ReportDetail {
  meta: ReportMeta
  report: BuilderReport
  decisions: ReportDecision[]
  /** 후보가 참고한 승인 사례 상세. 후보가 없거나 사례 저장소에서 찾지 못하면 null */
  caseDetail?: ReportCaseDetail | null
  /** 보고서에 나온 쿼리의 이름·원문·설명 (DBDP-Server #163, #196). 예전 서버는 보내지 않는다 */
  queries?: ReportQuery[]
  /**
   * 검증을 통과한 개선 후보 전체 (DBDP-Server #260). 후보 ID 순서다. 대표 후보("1")가 검증을 통과하지 못했으면
   * 목록에 없어서 첫 번째가 대표 후보가 아닐 수 있다. 후보가 없거나 예전 보고서면 빈 목록, 예전 서버는 보내지 않는다
   */
  candidates?: ReportCandidate[]
  /** 승인 대상 후보 (`SelectedCandidate`). 요청 때 고른 후보, DBA가 다른 후보를 승인하면 그 후보. 요청 전이면 null */
  selectedCandidate?: { candidateId: string; caseId: string | null } | null
  /** 원본 실측 요약 (분석 상세 `measuredSummary`와 같은 값). 실측을 건너뛰었거나 장애 보고서면 null */
  baselineSummary?: Schemas['PlanSummary'] | null
  /** 원본 실측 계획의 최대 행 수 추정 오차 (q-error, 배). 계산하지 못하면 null */
  baselineMaxQError?: number | null
  /** 화면 전용: 지금 보고 있는 후보. 서버 값이 아니다 (`withCandidate`가 채운다) */
  viewing?: { candidateId: string; label: string }
}

/** 보고서의 개선 후보 한 개 (DBDP-Server #260 `ReportCandidate`). 분석 상세 `rewrite.candidates[]`와 같은 값에 사례 상세·q-error·영향 분석을 더했다 */
export interface ReportCandidate {
  /** 백엔드 후보 ID. 대표 후보는 "1". 화면 이름(후보 A, B …)은 목록 순서로 붙인다 */
  candidateId: string
  caseId: string | null
  /** 후보 SQL. 볼 권한에 따라 상수를 가린다 */
  sql: string
  reason: string | null
  retrievalScore: number | null
  /** 의미 검증 (level, semantics, method, reason) */
  verification: Schemas['Verification'] | null
  /** Rewrite가 전달한 성능 비교 (status, originalMs, candidateMs) */
  performance: Schemas['Performance'] | null
  /** 백엔드가 이 후보를 실측한 요약. 실측하지 않았으면 null */
  measuredSummary: Schemas['PlanSummary'] | null
  /** 이 후보 실측 계획의 최대 q-error. 계산하지 못하면 null */
  maxQError: number | null
  caseDetail: ReportCaseDetail | null
  /** 이 후보 기준 영향받는 기존 쿼리. 대표 후보만 영향 분석을 해서 다른 후보는 null */
  impact: BuilderReport['impact'] | null
}

/**
 * 보고서의 쿼리 한 건. `queryId`로 `impact.affected_queries`와 맞춘다.
 * `sqlKind`: EXAMPLE 실제 문장 · NORMALIZED 값이 `$1`인 대표 문장 · INPUT 사용자가 입력한 원문.
 * 원문을 찾지 못하면(최근 7일 실행 기록 없음) `sql`·`sqlKind`가 null
 */
export interface ReportQuery {
  role: 'SUBJECT' | 'AFFECTED'
  queryId: string | null
  name: string | null
  description: string | null
  sql: string | null
  sqlKind: 'EXAMPLE' | 'NORMALIZED' | 'INPUT' | null
}

/** 참고한 승인 사례 상세 (`ReportCaseDetail`). 기록이 없는 값은 null */
export interface ReportCaseDetail {
  caseId: string
  /** approved · revoked 등. 보고서를 만든 뒤 철회됐을 수 있다 */
  approvalStatus: string | null
  approvedBy: string | null
  approvedAt: string | null
  /** 튜닝 방식 (예: decorrelate_grouped_average) */
  strategy: string | null
  explanation: string | null
  bottlenecks: string[]
  /** 승인한 대상 (default 또는 연결 UUID) */
  targetId: string | null
  dbKey: string | null
  /** 이번 검색에서의 유사도 (0~1) */
  retrievalScore: number | null
  /** 사례 검증 때 원본·튜닝 SQL 실행시간 중앙값 (ms) */
  originalMs: number | null
  tunedMs: number | null
}

// ---------------------------------------------------------------------------
// Report Builder v1.1 (DBDP-Agent docs/report.schema.json) 중 화면이 읽는 부분.
// 스키마 전체를 옮기지 않고 쓰는 필드만 적는다. 모르는 필드는 그대로 지나간다.
// ---------------------------------------------------------------------------

/**
 * 영역마다 붙는 수집 상태. `not_collected`는 0이나 "정상"이 아니라 "미수집"으로 보여 줘야 한다
 * (AI팀 명세의 규칙).
 */
export type SectionStatus = 'ok' | 'partial' | 'not_collected' | 'failed' | 'not_applicable'

interface Section {
  status: SectionStatus
  reason: string | null
}

/** 진단의 판단 축 하나. 상태와 그렇게 본 이유, 근거 번호 */
interface Axis {
  status: string
  reason: string | null
  evidence_refs?: string[]
}

export interface BuilderReport {
  schema_version: string
  report_id: string
  report_version: number
  created_at: string
  entry: {
    /** query_check = 개발자 SQL 점검, incident = 모니터링 알림 */
    type: 'query_check' | 'incident'
    target_id: string | null
    environment: string | null
  }
  conclusion: Section & {
    headline: string | null
    problem_class: string | null
    axes: {
      /** potentially_high · measured_high · no_high_cost_observed · unknown. 코드가 정한다 */
      query_cost?: Axis & {
        basis?: {
          latency_target_ms: number | null
          measured_ms: number | null
          /** 목표 시간의 출처. request = 요청에 적은 값, default = 기본값 */
          target_source?: string | null
          /** 실측이 제한 시간을 넘겼는지 */
          timed_out?: boolean
          /** 목표의 ±20% 안. 1회 측정이라 반복 측정을 권한다 */
          borderline?: boolean
        } | null
      }
      /** review_needed · not_established · deferred */
      tuning_need?: Axis
      /** conflict_observed · contention_candidate · no_risk_observed · unknown */
      operational_risk?: Axis
    } | null
    bottlenecks: {
      node_id: number | null
      location: string | null
      signal: string | null
      /** measured = 실측 계획, estimated = 예상 계획 */
      basis?: string | null
      claim: string
      evidence_refs?: string[]
    }[]
    /** 모니터링 진단의 주원인. Query Check 보고서에는 없다 */
    primary_cause?: {
      statement?: string | null
      entity?: string | null
      /** high · medium · low */
      confidence?: string | null
      confidence_basis?: string | null
    } | null
    /** 모니터링 진단의 원인 사슬 */
    causal_chain?: { order?: number; step: string; entity?: string | null }[]
  }
  /** 다음 경로를 정한 에이전트와 그 이유 문장 */
  route_source?: { agent: string; value: string; reasons: string[] }
  /** 선행 진단이 정한 다음 경로 */
  next_route: 'tuning_agent' | 'ops_report' | 'human_review' | 'closed' | null
  subject: {
    queries: {
      queryid: string | null
      sql: string
      /** 측정에 쓴 `$n` 값 (`{ "1": 42 }`) */
      parameters?: Record<string, unknown> | null
      /** provided · not_required · missing */
      parameter_state?: string | null
    }[]
    /** 쿼리가 읽는 테이블. 크기를 모으지 못하면 `rows`·`size_bytes`가 null */
    tables?: { name: string; rows?: number | null; size_bytes?: number | null }[]
  }
  rewrite: Section & {
    decision: {
      status: string
      reason_code: string
      selected_case_id: string | null
    } | null
    checks?: {
      scope: string
      case_id?: string | null
      check: { status: string; reason: string }
    }[]
    /** 화면용 묶음: candidate, no_case, precondition_failed, verification_failed, service_error … */
    reason_group: string | null
    original_sql: string | null
    candidate: { case_id: string; sql: string; reason: string } | null
  }
  /**
   * 권장 운영 조치 (Query Check `suggested_actions`). `next_route`가 `ops_report`일 때 채워지고,
   * 그 밖에는 보통 `not_applicable`이다. `kind` 예: index, statistics, config, capacity
   */
  ops_actions: Section & {
    items: {
      action: string
      /** low · medium · high */
      risk?: string | null
      kind?: string
      /** 이미 적용했는지. 지금은 늘 false(제안만 한다) */
      performed?: boolean
    }[]
  }
  verification: Section & {
    outcome:
      | 'passed'
      | 'failed'
      | 'inconclusive'
      | 'unknown'
      | 'not_run'
      | 'unavailable'
      | 'rejected_response'
      | null
    evidence_ref?: string | null
    /** not_run · result_compared · proven */
    level?: string | null
    /** rule_proof · formal_proof · result_comparison · not_run */
    method: string | null
    /** current_dataset · external_proof */
    scope: string | null
  }
  performance: Section & {
    measurement: 'measured' | 'estimated_only' | 'not_run' | null
    accepted: boolean
    original_ms: number | null
    candidate_ms: number | null
    /** Query Check가 원본 쿼리를 보며 모은 값. 모으지 못한 값은 null이거나 없다 */
    original_observation: {
      execution_ms: number | null
      same_statement_calls: number | null
      /** measured = 실측 계획, estimated = 예상 계획 */
      plan_basis?: string | null
      measurement_timed_out?: boolean | null
      /** 같은 테이블을 쓰는 다른 문장 수 */
      related_statements?: number | null
      related_writing_statements?: number | null
      select_lock_conflicts?: number | null
      other_lock_waits?: number | null
    } | null
  }
  prod_plan_check: Section & { result: 'match' | 'differs' | 'unavailable' | null }
  impact: Section & {
    affected_queries: { queryid: string | null; concern: string; claim: string }[]
  }
  environment_comparison: Section & { rows: { label?: string; claim?: string }[] }
  rule_advisories: { signal: { code: string; node?: string | null; relation?: string | null } }[]
  unverified: { source: string; message: string }[]
  dependency_errors: { dependency?: string; source?: string; message: string }[]
  /**
   * 주장마다 연결된 근거. 화면은 진단 주장(`diagnosis_claim`)만 보여 준다.
   * `id`는 `qc:<점검>:e2`처럼 오고, 축과 병목의 `evidence_refs`가 이 값을 가리킨다
   */
  evidence?: {
    id: string
    kind: string
    source_ref?: string | null
    observed_at?: string | null
    /** Query Check는 `{ source, claim }`, 모니터링은 `{ claim: { source, claim } }`로 준다 */
    data?: {
      source?: string
      reason?: string
      tool?: string
      rows?: number | null
      status?: string
      runtime_stats?: { calls: number; mean_ms: number; temp_blks_written: number } | null
      query?: { queryid?: string | null }
      plan?: { mode?: string; nodes?: { node?: string; depth?: number }[] }
      claim?: string | { source?: string; claim?: string }
    }
  }[]
  approval_target: {
    /** rewrite_sql = SQL만 변경, index_ddl = DDL 있음 */
    kind: string
    target_hash: string
    report_version: number
    /** 후보가 검증을 통과했는지. 승인 완료가 아니다 */
    verified: boolean
  } | null
}
