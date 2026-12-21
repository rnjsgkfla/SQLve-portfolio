import type { components } from './schema'

/**
 * OpenAPI 스펙에서 타입이 구체적으로 나오지 않는 공통 응답 타입.
 * 백엔드: com.dbdbdeep.global.dto.ErrorResponse
 */
export interface ErrorResponse<TDetail = unknown> {
  code: string
  message: string
  /** ISO-8601, Asia/Seoul */
  at: string
  /** 오류별 추가 정보. 없으면 응답에서 빠짐 */
  detail?: TDetail
}

/**
 * SQL 실행 오류 상세 (SQL_EXECUTION_FAILED 등).
 * 에디터에서 오류 위치에 밑줄을 긋고 hint를 보여줄 때 사용.
 */
export interface SqlErrorDetail {
  sqlState: string
  /** 사용자 원문 기준 0부터 */
  position?: number
  /** 1부터 */
  line?: number
  /** 1부터 */
  column?: number
  /** PostgreSQL HINT (예: "Perhaps you meant ...") */
  hint?: string
}

/**
 * DB 엔진. MVP 1은 PostgreSQL만 지원하고, 나머지는 필터 탭에만 보인다.
 * 백엔드 응답에 맞춰 대문자를 쓴다.
 */
export type DatabaseEngine = 'POSTGRESQL' | 'MYSQL' | 'MARIADB'

/**
 * DB 연결 상태. 백엔드 `ConnectionResponse.status`(UNKNOWN · OK · FAILED)를 화면 말로 옮긴 값이다.
 *
 * - `CONNECTED`: 마지막 접속 테스트가 성공 (OK)
 * - `DISCONNECTED`: 마지막 접속 테스트가 실패 (FAILED). 고를 수 없다
 * - `UNKNOWN`: 아직 테스트하지 않음. 접속 정보를 바꾸면 이 상태로 돌아간다.
 *   "끊김"이 아니라 "모름"이라 고를 수는 있게 두고, 카드에만 표시한다
 */
export type DatabaseConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'UNKNOWN'

/** 서비스 목록 응답 (GET /api/services): 엔진별 개수와 카드 목록 */
export type ServiceListResponse = components['schemas']['ServiceListResponse']

/** 서비스(DB 연결) 요약 한 건 */
export type ServiceSummary = components['schemas']['ServiceSummary']

/** 서비스 등록 요청 본문 (POST /api/services). 스테이징·운영 연결 한 쌍 */
export type ServiceCreateRequest = components['schemas']['ServiceCreateRequest']

/**
 * 서비스 선택 화면의 DB 카드 하나.
 *
 * `GET /api/services`의 `ServiceSummary`를 `toDatabaseSummary`
 * (src/api/connectionAdapter.ts)로 바꾼 값이다. 생성 타입은 모든 필드가 선택(optional)이라,
 * 화면이 비어 있는 경우를 다루지 않도록 어댑터에서 한 번만 메운다.
 */
export interface DatabaseSummary {
  /**
   * 서비스 id(UUID). 화면에서 고른 DB를 가리키는 값이다. 분석 요청·대시보드·ERD 맵에 그대로
   * 넘기면 서버가 역할에 맞는 연결(분석은 스테이징, 대시보드는 운영)을 고른다 (DBDP-Server#183)
   */
  id: string
  /** 분석 연결 id(스테이징, 없으면 운영). 연결 id만 받는 스키마 API(`/api/connections/{id}/schema`)에 쓴다 */
  connectionId: string
  /** 모니터링 연결 id(운영, 없으면 스테이징). 서비스 id를 받지 않는 자원 지표 API에 쓴다 */
  monitoringConnectionId: string
  /** 이 서비스에 속한 연결 id 전부. 예전에 연결 id로 고른 값이나 분석 기록의 연결 id를 서비스로 되찾을 때 쓴다 */
  connectionIds: string[]
  /** 서비스 이름 (예: 주문 서비스) */
  name: string
  /** 접속할 DB 이름 (예: imdb). 스테이징 기준 */
  serviceName: string
  /** 한 줄 설명 */
  description: string
  engine: DatabaseEngine
  /** 엔진 주 버전 (예: 17). 접속 테스트 전이면 null */
  engineVersion: string | null
  /** 두 연결을 합친 상태. 하나라도 끊기면 끊김, 둘 다 연결돼야 연결됨 */
  status: DatabaseConnectionStatus
  /** 역할별 연결 상태. 예전에 한 건만 등록한 서비스는 없는 쪽이 null */
  staging: DatabaseConnectionStatus | null
  production: DatabaseConnectionStatus | null
  /** 이 계정이 가장 최근에 쓴 DB면 true. 목록에서 한 건만 true다 */
  recentlyUsed: boolean
  /** 테이블 수(최신 스키마 수집 기준). 수집 전이면 null */
  tableCount: number | null
  /** 사람이 읽는 크기 문자열 (예: 2.1 GB). 수집 전이면 null */
  size: string | null
  /** 개선 필요 쿼리 수(판정 FIX·OPS_ACTION). 측정 전이면 null */
  slowQueryCount: number | null
  /** 최근 측정일(YYYY-MM-DD). 측정 전이면 null */
  measuredAt: string | null
}

/** DB 연결 (GET /api/connections, POST /api/connections) */
export type ConnectionResponse = components['schemas']['ConnectionResponse']

/** DB 연결 등록·수정 요청 본문 (POST /api/connections, POST /api/connections/test) */
export type ConnectionRequest = components['schemas']['ConnectionRequest']

/**
 * SSL 모드. 클라우드 DB는 REQUIRE 이상을 권장한다.
 * **대문자다.** 소문자로 보내면 백엔드가 400을 돌려준다.
 */
export type SslMode = NonNullable<ConnectionRequest['sslMode']>

/**
 * DB 환경. `PRODUCTION`이면 백엔드가 실측(EXPLAIN ANALYZE)을 하지 않고
 * 예상 실행계획으로만 진단한다. 비우면 `PRODUCTION`이다.
 */
export type DbEnvironment = NonNullable<ConnectionRequest['environment']>

/**
 * 연결 등록 다이얼로그가 모으는 값.
 *
 * 1차 MVP는 PostgreSQL만 지원하므로 DBMS 종류는 받지 않는다.
 * 서버에 보낼 때는 `toConnectionRequest`(src/api/connectionAdapter.ts)로 바꾼다.
 * 생성 타입(`ConnectionRequest`)은 `password`·`port`가 선택이지만, 등록 화면에서는
 * 둘 다 받으므로 여기서는 필수로 둔다.
 */
export interface ConnectionInput {
  /** 화면 표시용 연결 이름 (1~50자, 중복 불가) */
  name: string
  /** IP 또는 도메인 (예: 192.0.2.10, db.example.com) */
  host: string
  /** 1~65535 */
  port: number
  /** 접속할 DB 이름 (예: tpcds) */
  database: string
  /** 읽기 전용 계정 권장 */
  username: string
  /** 저장 후 다시 내려오지 않는다 (서버에서 암호화 저장) */
  password: string
  sslMode: SslMode
  /** 운영이면 실측을 건너뛴다 */
  environment: DbEnvironment
  /** 메모 (200자 이내) */
  description: string
  /**
   * DB 식별자. 같은 물리 DB를 가리키는 연결끼리 같은 값을 넣으면 Rewrite 승인 사례를 함께 쓴다.
   * 비우면 이 연결만의 범위다
   */
  dbKey: string
}

/**
 * 연결 테스트 결과 (POST /api/connections/test).
 *
 * 저장하지 않고 입력값으로 바로 접속을 시도한 결과다.
 * **실패해도 HTTP 200**이고 `success: false`와 `errorCode`로 구분한다.
 */
export type ConnectionTestResult = components['schemas']['ConnectionTestResponse']

/**
 * 백엔드의 로그인 사용자 응답 (POST /api/auth/login, GET /api/auth/me).
 *
 * 모든 필드가 선택(optional)이라, 화면이 쓰는 모습으로는
 * `toCurrentUser`(src/api/authAdapter.ts)가 바꿔 준다.
 */
export type MeResponse = components['schemas']['MeResponse']

/** 백엔드의 직무 코드 (MeResponse.role) */
export type RoleCode = 'DBA' | 'DEVELOPER'

/**
 * 로그인한 사용자 (헤더 사용자 영역).
 * `MeResponse`를 `toCurrentUser`로 바꾼 값이라, 화면에서 쓰는 필드는 비어 있지 않다.
 */
export interface CurrentUser {
  name: string
  /** 직무 표시 문구 (DBA · 개발자) */
  role: string
  /**
   * 직무 코드 (DBA · DEVELOPER). 보고서에서 볼 수 있는 범위를 정할 때 쓴다(`allowedScopes`).
   * 표시 문구(`role`)는 번역·표기가 바뀔 수 있으므로 판단에는 이 값을 쓴다.
   */
  roleCode: string
  /** 사번 */
  employeeNo: string
  /** 프로필 사진 URL. 없으면 null이고, 화면은 이름 첫 글자를 보여 준다 */
  profileImageUrl: string | null
}

/**
 * 로그인 폼이 모으는 값. 백엔드 요청 본문(`components['schemas']['LoginRequest']`)과 같다.
 */
export interface LoginFormValues {
  /** 사번 (예: 2024A0137) */
  employeeNo: string
  password: string
}

/**
 * ERD 맵 (GET /api/databases/{databaseId}/erd-map).
 *
 * 등록한 쿼리의 실측 실행계획을 테이블 단위로 모은 값이다. 실시간 지표가 아니라 분석이 끝날 때 바뀐다.
 * API가 나오면 `pnpm api:types`로 생성한 타입으로 바꾸고 이 타입들은 지운다.
 */
export interface ErdMap {
  /** 대상 DB 이름 */
  database: string
  /** 슬로우 판정 기준 (ms). 이 값 이상이거나 시간 초과면 슬로우 쿼리 */
  slowThresholdMs: number
  registeredQueries: number
  slowQueries: number
  /** 조인 선 단계 기준: 슬로우 조인 high회 이상 / mid회 이상 / 그 미만 */
  edgeLegend: { high: number; mid: number }
  nodes: ErdTable[]
  edges: ErdJoin[]
  /** 등록 쿼리에 한 번도 나오지 않아 맵에서 뺀 테이블 */
  hiddenTables: string[]
}

/** 맵의 테이블 하나 (노드) */
export interface ErdTable {
  /** 테이블 이름 */
  id: string
  /** 행 수 추정 (pg_class.reltuples). 한 번도 ANALYZE하지 않아 모르면 null */
  rows: number | null
  /** 인덱스 포함 크기 (byte) */
  bytes: number
  /** shared_buffers 대비 크기 (1이면 같음) */
  memoryRatio: number
  /** 팩트(사건이 쌓이는 큰 테이블) / 차원. 배치에만 쓴다 */
  role: 'fact' | 'dimension'
  registeredQueries: number
  slowQueries: number
  /** 시간 초과로 실측값이 없는 슬로우 쿼리 수 (슬로우 시간 합에서 빠짐) */
  timeoutQueries: number
  /** 슬로우 쿼리 실행계획에서 이 테이블을 읽은 노드의 자기 시간 합 (초) */
  slowTimeSec: number
  /** 전체 슬로우 시간 중 이 테이블 몫 (0~1) */
  slowTimeShare: number
  /** 마지막 통계 갱신 (ISO-8601). 기록이 없으면 null */
  lastAnalyze: string | null
  deadTupleRatio: number
  /** 병목 패턴. 영향(자기 시간)이 큰 순서, 최대 3개 */
  patterns: ErdPattern[]
  /** 이 테이블을 읽은 슬로우 쿼리. 실행시간이 긴 순서 */
  relatedSlowQueries: ErdSlowQuery[]
  /**
   * 이 테이블에 걸린 락. 백엔드가 아직 주지 않아 없을 수 있다 (없으면 맵에 락 표시를 하지 않는다).
   * `held`: 락을 쥔 세션 수, `blocking`: 그 락 때문에 다른 세션이 기다리는 중인지
   */
  locks?: { held: number; blocking: boolean }
}

export interface ErdPattern {
  /** DBDP-Server PlanWarning과 같은 코드 (예: SEQ_SCAN_LARGE, ROWS_REMOVED_HIGH) */
  code: string
  /** 화면에 그대로 보여 줄 설명 */
  text: string
  /** 이 패턴이 나온 쿼리 */
  queries: string[]
}

/**
 * SQL 분석으로 넘길 수 있는 쿼리 (대시보드 슬로우 쿼리, ERD 관련 슬로우 쿼리).
 * 백엔드는 문장과 참조를 준다(DBDP-Server #69). 화면 상수 가리기를 꺼서(Server#135) 문장은 원문이다.
 */
export interface AnalyzableQuery {
  /** 전체 문장. 이름은 스펙을 따르며, Server#135 뒤로는 가리지 않은 원문이다 */
  maskedSql?: string | null
  /** 분석을 요청할 때 원문 대신 보내는 참조. 분석할 수 없는 쿼리면 null */
  sqlRef?: string | null
  /** 전환용 원문. `sqlRef`를 아예 주지 않는 응답(예전 백엔드, 시연 목)에서만 쓴다 */
  sql?: string | null
}

export interface ErdSlowQuery extends AnalyzableQuery {
  /** 등록 쿼리 이름 */
  query: string
  /** 실행시간 (초). 시간 초과면 제한 시간 */
  seconds: number
  status: 'ok' | 'timeout' | 'error'
  /** 해당하는 병목 패턴 번호 (ErdTable.patterns 순서, 1부터) */
  patterns: number[]
}

/** 실제로 조인한 테이블 쌍 (선) */
export interface ErdJoin {
  source: string
  target: string
  /** FK로 이어진 관계인지 */
  fk: boolean
  /** FK 설명 (예: store_sales(ss_item_sk)→item) */
  fkColumns: string[]
  /** 이 조인을 쓴 등록 쿼리 수 */
  joinQueries: number
  /** 그중 슬로우 쿼리 수 */
  slowJoinQueries: number
  /** 이 조인 노드의 가장 큰 행 수 추정 오차 (실제 / 예상, 1이면 정확) */
  maxQError: number
  /** 가장 큰 오차가 나온 쿼리와 조인 방식 */
  worst: { query: string; node: string } | null
  /** 조인 조건 예시 (최대 3개) */
  conditions: string[]
}

/**
 * SQL 분석 결과 화면이 쓰는 값.
 *
 * 백엔드 응답(`AnalysisDetailResponse`, `PlanView`)을 `src/api/analysisAdapter.ts`가 이 형식으로 바꾼다.
 * 개선 후보는 Rewrite 응답에서 가져오고, 노드–SQL 연결(`sqlLinks`)은 원본 SQL AST의 위치와
 * 실행계획의 테이블, 별칭, 조건을 기준으로 프론트에서 구성한다.
 */
export interface AnalysisRequest {
  /** 분석 대상 DB. 고르지 않았으면 null */
  databaseId: string | null
  queryName: string
  /** 직접 쓴 원문. `sqlRef`가 있으면 가져온 쿼리라 서버로 보내지 않고 참조만 보낸다 */
  sql: string
  /** 원문 대신 보내는 참조. 직접 쓴 SQL이면 null */
  sqlRef?: string | null
  policyId: string
  /** 쿼리 개선 방향(의도, DBDP-Server#163). AI가 판단 근거로 쓴다. 비우면 보내지 않는다 */
  intent?: string
}

/** 판정. 정책의 슬로우 기준 안에서 실행되면 OK */
export type AnalysisVerdict = 'NEEDS_IMPROVEMENT' | 'OK'

/**
 * `개선 필요`의 세부 판정 (백엔드 AI 판정 그대로). 할 일이 달라 화면 문구를 나눈다.
 * - `FIX`: 쿼리를 고칠 것. 이때만 Rewrite(재작성 후보 찾기)를 부른다
 * - `OPS_ACTION`: SQL이 아니라 운영 조치(인덱스·통계·설정 등)가 먼저
 * - `NEEDS_REVIEW`: 근거가 부족해 사람이 검토해야 함
 */
export type AnalysisDecision = 'FIX' | 'OPS_ACTION' | 'NEEDS_REVIEW'

/** 원본과 후보를 같은 잣대로 비교하는 네 지표 */
export interface AnalysisMetrics {
  /** 실측 실행시간 (ms) */
  execMs: number
  /** 최대 행 수 추정 오차 (q-error, 배). 실측 행 수가 없어 계산하지 못하면 null */
  maxQError: number | null
  /** 디스크에서 읽은 블록 수 (shared read) */
  diskReadBlocks: number
  /** 그 블록의 용량 (byte) */
  diskReadBytes: number
  /** 버퍼에서 찾은 블록 수 (shared hit) */
  bufferHitBlocks: number
}

/** 판정이 정상일 때 항목별 양호 표시 */
export interface AnalysisCheck {
  label: string
  value: string
  description: string
  /** 기준 안에 들면 true(`✓ 양호`). 판정은 AI가 하므로 값이 기준을 넘을 수 있다. 생략하면 true */
  ok?: boolean
}

/** 개선 후보 하나 */
/** 후보 API는 실행시간만 실측해 줄 수 있다. 제공되지 않은 나머지 지표는 null이다. */
export type CandidateMetrics = {
  [Key in keyof AnalysisMetrics]: Key extends 'execMs' ? number : number | null
}

export interface AnalysisCandidate {
  /** 화면에 그대로 쓰는 짧은 식별자 (예: A) */
  id: string
  /** 백엔드 후보 ID (`"1"`~`"3"`, 대표 후보는 `"1"`). 후보 실행계획 조회와 승인 요청에 쓴다 */
  candidateId?: string
  /** 백엔드가 이 후보의 실측 실행계획을 저장했는지. true일 때만 후보 계획을 조회한다 */
  planAvailable?: boolean
  /** 후보 이름 (예: 복합 인덱스) */
  name: string
  /** 실험으로 결과가 같고 빨라지는지 확인했는지 */
  verified: boolean
  /** 실측값. 아직 측정하지 않았으면 null */
  metrics: CandidateMetrics | null
  /** 원본 대비 몇 배 빨라지는지. 측정 전이면 null */
  speedup: number | null
  /** 이 후보를 적용하면 같이 좋아지는 등록 쿼리 이름 */
  affectedQueries: string[]
  /** 적용할 SQL (DDL 또는 고친 쿼리) */
  sql: string
  /**
   * 이 후보의 실측 실행계획 (`GET /plan?kind=candidate_measured&candidateId=`). `planAvailable`이 false이거나
   * 조회하지 못했으면 없다. 노드–SQL 연결은 후보 SQL(화면에 보이는 정리된 문장) 기준이다.
   */
  plan?: PlanNode[]
  /** 왜 좋아지는지 설명 */
  effect: string
  /** 검증 방법과 결과. 측정 전이면 null */
  verification: string | null
}

/**
 * Rewrite 결과 상태 (`AnalysisDetailResponse.rewrite`).
 *
 * - `status`: `not_required` · `running` · `blocked` · `failed` · `candidate_ready` · `candidate_unverified` · `report_only`
 * - `reasonCode`: `NO_RELEVANT_CASE`(승인 사례 없음), `CASE_NOT_APPLICABLE`(사례는 있으나 적용 조건 불충족),
 *   `INSUFFICIENT_EVIDENCE`(근거 부족) 등
 */
export interface RewriteOutcome {
  status: string
  reasonCode: string | null
  errorCode: string | null
  /**
   * 결과 비교가 실제로 원본과 다르다고 나왔는지 (`verification.semantics === 'failed'`). `CANDIDATE_REJECTED`는
   * 구문·사례 참조·검증 응답 불일치 등에도 쓰이므로 이 값이 true일 때만 "결과가 원본과 다름"이라고 쓴다
   */
  resultDiffers?: boolean
}

/** 병목 원인 설명과 원인 태그 */
export interface AnalysisCause {
  text: string
  tags: string[]
}

/**
 * 노드 강조. 전체 실행시간 중 비중이 50% 이상이면 TIME(병목, 빨강), 20% 이상이면 WARNING(주의, 주황).
 * 예상 계획(실측 없음)은 시간이 없어 칠하지 않는다(null)
 */
export type PlanNodeIssue = 'TIME' | 'WARNING'

/** 실행계획 노드가 SQL의 어느 부분에서 나왔는지 */
export interface PlanSqlLink {
  /** SQL 코드 오른쪽에 붙는 라벨 (예: ss 필터) */
  label: string
  /** 1부터 */
  startLine: number
  /** 1부터, 한 줄이면 startLine과 같다 */
  endLine: number
  /** 그 줄의 SQL 조각 */
  snippet: string
  description: string
}

/** 실행계획 노드 하나 */
export interface PlanNode {
  id: string
  /** 부모 노드 id. 루트면 null */
  parentId: string | null
  /** 노드 종류 (예: Seq Scan) */
  type: string
  /** 대상 테이블과 별칭 (예: store_sales ss). 없으면 null */
  target: string | null
  /** 자식을 뺀 이 노드의 시간 (ms) */
  selfTimeMs: number
  /** 전체 실행시간 중 비중 (%) */
  timePercent: number
  /** 반복 조회 수 */
  loops: number
  /** 조회마다 걸러서 버린 행 평균. 없으면 null */
  rowsRemovedPerLoop: number | null
  /** 조회 1회 기준 예상 행 수 */
  estimatedRows: number
  /** 조회 1회 평균 실제 행 수. 실측이 없으면(예상 계획) null */
  actualRows: number | null
  issue: PlanNodeIssue | null
  /** 우선 확인 순서 (1부터). 병목이 아니면 null */
  priority: number | null
  /** 노드 아래 붙는 한 줄 설명 */
  note: string | null
  /** 관련 병목 패턴 (예: 인덱스 밖 필터) */
  patterns: string[]
  sqlLinks: PlanSqlLink[]
  /** 인덱스 스캔이면 쓴 인덱스 이름 */
  indexName?: string | null
  /** 노드에서 거른 조건 (`Filter`) */
  filter?: string | null
  /** 인덱스로 찾은 조건 (`Index Cond`) */
  indexCond?: string | null
  /** 실제 행 수 ÷ 예상 행 수 (백엔드 `rowEstimateRatio`). 실측이 없으면 null */
  rowEstimateRatio?: number | null
  /** 이 노드가 버퍼에서 찾은 블록 수 (shared hit). 실측이 없으면 null */
  sharedHitBlocks?: number | null
  /** 이 노드가 디스크에서 읽은 블록 수 (shared read). 실측이 없으면 null */
  sharedReadBlocks?: number | null
}

/** 분석 결과 한 건 */
export interface AnalysisResult {
  id: string
  databaseId: string | null
  /** SQL 입력 화면에서 넣은 쿼리 이름 */
  queryName: string
  /** 분석한 SQL. `sqlMasked`면 상수를 가린 문장 */
  sql: string
  /** 상수를 가렸는지. true면 `sql`을 고치거나 원문처럼 다시 보낼 수 없다 */
  sqlMasked?: boolean
  /** ISO-8601 */
  createdAt: string
  /** 적용한 정책의 슬로우 기준 (초) */
  slowThresholdSec: number
  verdict: AnalysisVerdict
  /** `개선 필요`의 세부 판정. 정상이면 null. 없으면(예전 결과) `FIX`로 본다 */
  decision?: AnalysisDecision | null
  /** 원본 쿼리 실측값 */
  baseline: AnalysisMetrics
  /** 판정이 정상일 때 쓰는 항목별 양호 표시. 개선 필요면 빈 배열 */
  checks: AnalysisCheck[]
  /** 판정이 정상이면 null */
  cause: AnalysisCause | null
  /** 실측 실행시간이 짧은 순서. 판정이 정상이면 빈 배열 */
  candidates: AnalysisCandidate[]
  /**
   * 검증 단계에서 부른 Rewrite 결과 상태(#121). 후보가 없을 때 왜 없는지 나누는 데 쓴다.
   * 보고서 단계에 도달하지 않았거나 예전 결과면 null
   */
  rewrite?: RewriteOutcome | null
  /** 원본 쿼리의 실측 실행계획. 판정이 정상이면 빈 배열 */
  plan: PlanNode[]
  /**
   * 실측(EXPLAIN ANALYZE)을 건너뛴 이유. 시간 초과나 운영 DB면 백엔드가 실측 없이 예상 실행계획으로
   * 진단한다. 이때 `baseline`의 실측 지표는 값이 없어 0이므로 화면은 `측정 안 됨`으로 보여 준다.
   * 실측했으면 없다(null 또는 생략).
   */
  unmeasuredReason?: string | null
  /** `plan`이 실측 계획인지 예상 계획인지. 예상 계획이면 노드 비중(%)은 예상 비용 기준이다. 생략하면 실측 */
  planKind?: 'measured' | 'estimated'
  /** 보고서 제목 (DBDP-Server#163). 입력하지 않았으면 null */
  title?: string | null
  /** 백엔드가 고른 병목 노드 id (`summary.slowestNodeId`) */
  slowestNodeId?: string | null
}

/**
 * 대시보드 [대시보드] 탭의 지표 묶음 (GET /api/databases/{databaseId}/dashboard).
 *
 * 실시간 지표 API가 아직 없어 OpenAPI 스펙(`schema.d.ts`)에 타입이 없다. 그동안은 MSW 목 응답을 쓰고,
 * API가 나오면 `pnpm api:types`로 생성한 타입으로 바꾸고 이 타입은 지운다.
 * 수집한 지표가 없는 DB는 404로 돌려주고, 화면은 오류 대신 안내 문구를 보여 준다.
 */
export interface DashboardOverview {
  /** 대상 DB 이름 */
  database: string
  /** 측정 시각 (ISO-8601) */
  measuredAt: string
  /** 집계 기간 (예: 최근 24시간) */
  rangeLabel: string
  /** 위쪽 지표 카드. 오류, 락 대기 세션, 방치된 트랜잭션, 슬로우 쿼리 순서 */
  stats: DashboardStat[]
  responseTime: DashboardChart
  traffic: DashboardChart
  /** 실행 시간이 긴 순서 */
  slowQueries: DashboardSlowQuery[]
  lockWaits: DashboardLockWait[]
  /** 차트에서 튄 구간을 고르면 보여 주는 원인 */
  spikeCauses: DashboardSpikeCause[]
}

/**
 * 응답시간 산점도 (GET /api/databases/{databaseId}/metrics/response-points).
 *
 * 점 하나가 **한 쿼리(queryId+user)의 1분 평균**이다. 1분마다 지표별 상위 10개만 저장하므로
 * 표본에 든 쿼리만 점이 된다. `at`이 `/dashboard`의 1분 값과 같은 분 끝 시각이라, 아래에
 * 겹쳐 그리는 트래픽 선과 가로축을 그대로 나눠 쓴다.
 */
export interface ResponsePoints {
  /** 조회 구간 (ISO-8601) */
  from: string
  to: string
  stepSeconds: number
  /** 구간 전체 평균 (ms). 1.5배·2.5배 선의 기준이다. 끝난 SQL이 없으면 null */
  averageMs: number | null
  /** 점 중 가장 큰 값 (ms). 점이 없으면 null */
  maxMs: number | null
  points: ResponsePoint[]
}

/** 평소보다 느린 정도. 평소 = 그 쿼리의 직전 30분 평균, 없으면 구간 평균 */
export type ResponseTone = 'normal' | 'warn' | 'critical'

/** 산점도의 점 하나 */
export interface ResponsePoint {
  /** 그 1분의 끝 시각 (ISO-8601) */
  at: string
  /** DONE(끝난 쿼리). 실행 중 쿼리는 `/dashboard`의 slowQueries가 따로 준다 */
  kind: string
  /** 그 1분 동안 이 쿼리의 평균 실행 시간 (ms) */
  ms: number
  calls: number
  /** pg_stat_statements queryid. JS 정밀도를 넘겨서 문자열로 온다 */
  queryId: string
  user: string
  /** 한 줄로 줄인 쿼리. 상수는 $n으로 바뀌어 있다 */
  query: string
  tone: ResponseTone
  /** 분석 요청용 참조 (30분 유효). 넘길 수 없는 쿼리는 null */
  sqlRef: string | null
  /**
   * `sqlRef`가 가리키는 문장 전체 (줄바꿈 유지, 화면 가림 규칙 적용). SQL 입력 화면에 채운다.
   * `query`는 한 줄·80자로 잘린 목록용이다. 참조가 없거나 이 필드를 주기 전 백엔드면 비어 있다(DBDP-Server#193)
   */
  maskedSql?: string | null
}

/** 평균 실행 시간 상위 쿼리 (GET /api/databases/{databaseId}/queries/top) */
export interface TopQueries {
  from: string
  to: string
  queries: TopQuery[]
}

/** Top 3 표의 행 하나. 지금 실행 중인 쿼리가 아니라 구간 동안의 집계다 */
export interface TopQuery {
  queryId: string
  user: string
  /** 한 줄로 줄인 쿼리. 상수는 $n으로 바뀌어 있다 */
  query: string
  /** 구간 평균 실행 시간 (ms) = 실행 시간 합 / 호출 수 */
  avgMs: number
  /** 1분 평균 중 가장 큰 값 (ms). 한 번의 실행 최대값이 아니다 */
  maxMs: number
  /** 표본에 잡힌 호출 수 */
  calls: number
  /** 분석 요청용 참조 (30분 유효). 넘길 수 없는 쿼리는 null */
  sqlRef: string | null
  /**
   * `sqlRef`가 가리키는 문장 전체 (줄바꿈 유지, 화면 가림 규칙 적용). SQL 입력 화면에 채운다.
   * `query`는 한 줄·80자로 잘린 목록용이다. 참조가 없거나 이 필드를 주기 전 백엔드면 비어 있다(DBDP-Server#193)
   */
  maskedSql?: string | null
}

/**
 * 대시보드 쿼리 하나의 전체 문장 (GET /api/databases/{databaseId}/queries/{queryId}/statement).
 * 산점도·Top 3의 `query`는 한 줄·80자 목록용이고, 참조가 없는 쿼리는 `maskedSql`도 비어 있어
 * 누를 때 따로 받는다. 스펙에 들어오면 생성 타입으로 바꾼다
 */
export interface QueryStatement {
  queryId: string
  /** 서비스 쿼리 id(지문). 서비스 쿼리 목록에 없으면 null */
  serviceQueryId: string | null
  /** JPA식 이름(서비스 쿼리 목록). 없으면 null */
  name: string | null
  /** 입력란에 채울 SQL. 실제 문장이 있으면 그것, 없으면 $n 전체 문장. 화면 가리기가 켜져 있으면 null */
  sql: string | null
  /** 상수를 가린 문장(화면 표시용) */
  maskedSql: string
  /** `$1` 같은 자리표시가 있어 값을 넣어야 분석된다 */
  hasParameters: boolean
  /** 저장 길이(500자)에서 잘린 문장이라 그대로는 분석이 실패할 수 있다 */
  truncated: boolean
  /** 분석 요청에 sql 대신 보낼 참조. 실제 문장이 있는 조회문만 */
  sqlRef: string | null
}

/** 자원 시계열 응답 (GET /api/monitoring/resources) */
export type ResourcesResponse = components['schemas']['ResourcesResponse']

/** 지표 하나의 시계열. `metric`은 cpu(cores) · memory(bytes, PSS) · connections(count) */
export type ResourceSeries = components['schemas']['ResourceSeries']

/**
 * 자원 현황 한 줄 (왼쪽 레일과 펼친 패널).
 *
 * `toDashboardResources`(src/api/monitoringAdapter.ts)가 시계열에서 만든 값이다.
 * 와이어프레임에는 CPU·메모리·디스크 읽기·커넥션 넷이 있지만, 응답에 디스크 읽기가 없어
 * 지금은 셋만 나온다.
 */
export interface DashboardResource {
  /** 펼친 패널에 쓰는 이름 (예: CPU 사용량) */
  label: string
  /** 접힌 레일에 쓰는 짧은 이름 (예: CPU) */
  shortLabel: string
  /** 화면에 그대로 쓰는 값 (예: 2.22). 값이 없으면 `-` */
  value: string
  /** 단위 (예: cores, MB, 개) */
  unit: string
  /**
   * 막대 채움 비율 (0~1). 100%를 가리키는 기준값(코어 수, max_connections)을 응답이 주지
   * 않아 **받은 구간의 최대값 대비**다.
   */
  ratio: number
  /** 펼친 패널 아래 한 줄 설명. 구간 최대값을 적는다 */
  note: string | null
  /**
   * 스파크라인 칸 높이 비율 (0~1), 오래된 값부터.
   * **수집이 안 된 칸은 `null`이다.** 0으로 채우면 "자원을 안 썼다"로 읽힌다.
   */
  samples: (number | null)[]
}

/** 위쪽 지표 카드 하나 */
export interface DashboardStat {
  label: string
  value: string
  unit: string
  note: string
}

/** 응답시간, 트래픽 선 차트 하나 */
export interface DashboardChart {
  title: string
  /** 오른쪽 위 단위 (예: ms, /s) */
  unit: string
  /** 세로축 최대값. 점 값을 이 값으로 나눠 높이를 잡는다 */
  max: number
  /** 세로축 눈금 라벨, 위에서 아래로 */
  yTicks: string[]
  xTicks: DashboardChartTick[]
  /** 범례 표의 값 두 열 제목 (예: 평균, 구간 최대) */
  legendColumns: [string, string]
  series: DashboardSeries[]
  spikes: DashboardSpike[]
}

export interface DashboardChartTick {
  label: string
  /** 가로 위치 비율 (0~1) */
  at: number
}

export interface DashboardSeries {
  id: string
  /** 범례에 쓰는 이름 (예: QPS (쿼리/s)) */
  name: string
  /** 선 색. brand는 포인트 컬러, ink는 검정 */
  tone: 'brand' | 'ink'
  /** 선 아래를 옅게 칠할지 */
  fill?: boolean
  /** 오래된 값부터. 점 간격은 일정하다. 수집이 안 된 점은 null (0으로 채우지 않음) */
  points: (number | null)[]
  /** 범례의 값 두 개 (legendColumns 순서) */
  legendValues: [string, string]
}

/** 차트에서 튄 구간 하나 */
export interface DashboardSpike {
  id: string
  /** 구간 라벨 (예: 07:30–07:45) */
  label: string
  /** 가로 위치 비율 (0~1) */
  at: number
  /** 고르면 열리는 원인 (DashboardSpikeCause.id) */
  causeId: string
}

/** 슬로우 쿼리 표의 행 하나 */
export interface DashboardSlowQuery extends AnalyzableQuery {
  pid: number
  /** DB 계정 */
  user: string
  /** 앱 이름(application_name). 여러 앱이 한 계정을 함께 쓰면 이것으로 구분한다. 설정하지 않았으면 null */
  app?: string | null
  /** 원인 태그 (예: I/O, CPU). 없으면 null */
  cause: string | null
  /** 실행 시간 표시 문구 (예: 18.9 s) */
  duration: string
  /** 표에 보여 줄 쿼리 앞부분 */
  query: string
  /** 등록 쿼리 이름. SQL 분석으로 넘길 때 쓴다. 없으면 null */
  queryName: string | null
}

/** 락을 쥔 세션인지, 기다리는 세션인지 */
export type DashboardLockKind = 'HOLDING' | 'WAITING'

/** 락 대기 표의 행 하나. 락 해제는 서비스에서 할 수 없어 대기 현황만 보여 준다 */
export interface DashboardLockWait {
  pid: number
  kind: DashboardLockKind
  /** DB 계정. 쥔 세션 정보를 볼 수 없으면 `-` */
  user: string
  /** 앱 이름(application_name). 설정하지 않았으면 null */
  app?: string | null
  table: string
  /** 락 대기 관계 (예: 세션 2개 대기시킴, 48213 대기 중) */
  relation: string
  duration: string
}

/** 튄 구간 원인 패널 내용 */
export interface DashboardSpikeCause {
  id: string
  /** 패널 제목 (예: 응답 지연 원인) */
  title: string
  /** 구간 (예: 07:30 – 07:45) */
  range: string
  /** 구간 길이 (예: 15분 구간) */
  rangeLength: string
  /** 최고 시각과 비교 기준 */
  peakNote: string
  summary: DashboardSpikeSummary
  changes: DashboardSpikeChange[]
  queries: DashboardSpikeQuery[]
}

export interface DashboardSpikeSummary {
  /** 어떤 지표인지 (예: 응답, QPS) */
  metric: string
  /** 원인 유형 추정 (예: I/O형 추정) */
  typeBadge: string
  /** 평소 대비 배수 (예: 평소 4.6×) */
  ratioBadge: string
  before: string
  after: string
  /** 값 뒤 단위. 없으면 빈 문자열 */
  unit: string
  /** 한두 문장 설명 */
  text: string
}

/** 주요 변화 한 줄 */
export interface DashboardSpikeChange {
  label: string
  before: string
  after: string
  /** 배수나 변화 없음 표시. 없으면 null */
  badge: string | null
  /** 눈에 띄는 변화면 값을 진하게 */
  highlight: boolean
}

/** 원인 쿼리 한 줄 */
export interface DashboardSpikeQuery {
  /** 1부터 */
  rank: number
  /** 표에 보여 줄 쿼리 앞부분 */
  sql: string
  /** SQL 분석으로 넘길 원문. 없으면 분석 버튼을 누를 수 없다 */
  fullSql: string | null
  queryName: string | null
  user: string
  /** 새로 등장, 평소 3.1× 같은 표시 */
  badge: string
  /** 막대 왼쪽 이름 (예: DB 디스크 읽기) */
  shareLabel: string
  /** 구간에서 차지한 비중 (0~1) */
  share: number
}
