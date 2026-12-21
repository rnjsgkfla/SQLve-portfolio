import type {
  BuilderReport,
  ReportDecision,
  ReportDetail,
  ReportPerson,
  ReportStatus,
  ReportScope,
  SectionStatus,
} from '@/api/report'
import { warningLabel } from '@/api/analysisAdapter'
import { ROLE_LABELS } from '@/api/authAdapter'

/** 화면에서 쓰는 의미 색. 값이나 판정 글자에 쓴다 */
export type Tone = 'good' | 'bad' | 'warn' | 'muted' | 'plain'

/** 의미 색 → 글자 색 클래스 */
export const TONE_TEXT: Record<Tone, string> = {
  good: 'text-state-good-text',
  bad: 'text-state-bad',
  warn: 'text-state-warn',
  // 옅은 회색(ink-tertiary)은 흰 바탕 대비가 3.1:1이라 글자에는 쓰지 않는다
  muted: 'text-ink-secondary',
  plain: 'text-ink-secondary',
}

/** 상태 문구와 색. 요청 전만 빈 점, 나머지는 채운 점으로 그린다 (`ReportStatus`) */
export const STATUS_META: Record<ReportStatus, { label: string; tone: Tone; hollow?: boolean }> = {
  DRAFT: { label: '요청 전', tone: 'plain', hollow: true },
  PENDING: { label: '승인 대기', tone: 'warn' },
  TUNING_REQUESTED: { label: '튜닝 대기', tone: 'warn' },
  HOLD: { label: '보류', tone: 'plain' },
  REJECTED: { label: '반려', tone: 'bad' },
  APPROVED: { label: '승인', tone: 'good' },
  NO_ACTION: { label: '조치 불필요', tone: 'plain' },
  TUNING_STARTED: { label: '튜닝 시작', tone: 'good' },
}

export interface StatusTab {
  key: string
  label: string
  /** null이면 전체 */
  statuses: ReportStatus[] | null
}

const TAB: Record<'all' | 'draft' | 'waiting' | 'hold' | 'approved' | 'rejected', StatusTab> = {
  all: { key: 'all', label: '전체', statuses: null },
  draft: { key: 'draft', label: '요청 전', statuses: ['DRAFT'] },
  waiting: { key: 'waiting', label: '승인 대기', statuses: ['PENDING', 'TUNING_REQUESTED'] },
  hold: { key: 'hold', label: '보류', statuses: ['HOLD'] },
  approved: { key: 'approved', label: '승인', statuses: ['APPROVED', 'TUNING_STARTED'] },
  rejected: { key: 'rejected', label: '반려', statuses: ['REJECTED', 'NO_ACTION'] },
}

/**
 * 보고서 목록 화면. 역할마다 보여 주는 것이 다르다.
 * - `developer`: 내가 내보낸 보고서만
 * - `dba`: 요청받은 보고서 + 내가 만든 보고서를 한 목록으로 (누가 만들었는지는 `요청자` 칸)
 */
export type ListView = 'dba' | 'developer'

/**
 * 목록 탭. 처음 열리는 탭이 맨 앞이다 (개발자 = 전체, DBA = 승인 대기).
 * 후보 있음·없음 흐름의 상태를 같은 탭에 묶는다
 * (승인 대기 = 승인 대기 + 튜닝 대기, 승인 = 승인 + 튜닝 시작, 반려 = 반려 + 조치 불필요).
 *
 * `요청 전`은 내보내고 아직 요청하지 않은 내 보고서라, DBA 목록에서는 전체 탭에서만 보인다.
 */
export const STATUS_TABS: Record<ListView, StatusTab[]> = {
  developer: [TAB.all, TAB.draft, TAB.waiting, TAB.hold, TAB.approved, TAB.rejected],
  dba: [TAB.waiting, TAB.hold, TAB.approved, TAB.rejected, TAB.all],
}

/** 결정 버튼 문구 */
export const CHOICE_LABELS: Record<ReportDecision['choice'], string> = {
  REQUEST: '요청',
  CANCEL: '요청 취소',
  HOLD: '보류',
  REJECT: '반려',
  APPROVE: '승인',
  NO_ACTION: '조치 불필요',
  START_TUNING: '튜닝 시작',
}

/** 결정을 기다리는 상태인지 */
export function isWaiting(status: ReportStatus) {
  return status === 'PENDING' || status === 'TUNING_REQUESTED'
}

/**
 * 로그인 사용자가 볼 수 있는 보고서 범위. 처음 열리는 범위가 맨 앞이다.
 * - DBA: 받은 요청(`inbox`)과 내 보고서(`mine`)
 * - 그 밖(개발자): 내 보고서(`mine`)만. `inbox`는 백엔드가 403을 준다
 *
 * 표시 문구(`CurrentUser.role`)가 아니라 직무 코드(`roleCode`, DBA · DEVELOPER)를 받는다.
 */
export function allowedScopes(roleCode: string | undefined): ReportScope[] {
  return roleCode?.includes('DBA') ? ['inbox', 'mine'] : ['mine']
}

/**
 * 주소의 범위를 역할에 맞춰 정한다. 역할이 볼 수 없는 범위(개발자의 `inbox`)나 모르는 값이면
 * 역할의 기본 범위로 바꾼다. 그래서 개발자는 주소를 고쳐도 받은 요청 화면을 열 수 없다(#101).
 *
 * 예전 주소(`?view=developer|dba`)도 읽는다(북마크, 공유한 링크).
 */
export function resolveScope(
  params: URLSearchParams,
  roleCode: string | undefined,
  fallback?: ReportScope,
): ReportScope {
  const allowed = allowedScopes(roleCode)
  const legacy = LEGACY_VIEW[params.get('view') ?? '']
  const asked = params.get('scope') ?? legacy
  return (
    allowed.find((scope) => scope === asked) ??
    allowed.find((scope) => scope === fallback) ??
    allowed[0]
  )
}

/** 예전 주소의 `?view=` 값 → 범위 */
const LEGACY_VIEW: Record<string, ReportScope | undefined> = { developer: 'mine', dba: 'inbox' }

/** 주소가 이미 그 범위를 가리키는지. 아니면 화면이 주소를 고친다(`?view=` 지우고 `?scope=`) */
export function isCanonicalScope(params: URLSearchParams, scope: ReportScope) {
  return params.get('scope') === scope && !params.has('view')
}

/** 값이 없는 자리에 적는 글자. 0이나 빈칸으로 두면 "없다"와 "모른다"가 구분되지 않는다 */
export const DASH = '-'

/** 실행시간: 6,800 → `6.8 s`, 120.5 → `121 ms` */
export function formatMs(ms: number) {
  if (ms >= 1000) {
    const seconds = ms / 1000
    return `${seconds >= 100 ? Math.round(seconds) : seconds.toFixed(1)} s`
  }
  return `${Math.round(ms)} ms`
}

/** 줄어든 비율: 54,200 → 6,800이면 `−87%` */
export function reduction(originalMs: number, candidateMs: number) {
  const percent = Math.round(((candidateMs - originalMs) / originalMs) * 100)
  // 빼기 부호(−)는 하이픈보다 숫자와 폭이 맞는다
  return percent < 0 ? `−${-percent}%` : `+${percent}%`
}

/** 한국 시간 `2026-11-24 15:10` */
export function formatDateTime(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  // sv-SE 로캘은 `YYYY-MM-DD HH:mm` 형식으로 나온다
  return date.toLocaleString('sv-SE', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 목록용 짧은 시각 `11-24 15:10` */
export function formatShortDateTime(value: string) {
  return formatDateTime(value).slice(5)
}

/**
 * 영역이 비어 있을 때의 문구. 값이 있으면(ok, partial) null.
 * AI팀 명세 규칙대로 미수집을 0이나 "정상"으로 그리지 않는다.
 */
export function missingLabel(status: SectionStatus) {
  if (status === 'ok' || status === 'partial') return null
  if (status === 'not_applicable') return '해당 없음'
  if (status === 'failed') return '수집 실패'
  return '미수집'
}

/**
 * 영역이 비어 있는 까닭(`reason`) 가운데 화면에 적을 수 있는 것만 돌려준다.
 * 에이전트가 영어로 고정해 둔 내부용 문장(`Original-only observation; …`)이 그대로 보이지 않게,
 * 한글이 없는 문장은 적지 않는다. 그때는 상태(미수집 …)만 남는다.
 */
export function shownReason(reason: string | null | undefined) {
  return reason && /[가-힣]/.test(reason) ? reason : null
}

/** 후보를 만들지 않은 이유 (`rewrite.decision.reason_code`) */
const REASON_CODE_LABELS: Record<string, string> = {
  NO_RELEVANT_CASE: '적용할 수 있는 승인 사례 없음',
  RESULT_COMPARISON_PASSED: '결과 비교 통과',
}

export function reasonCodeLabel(code: string) {
  return REASON_CODE_LABELS[code] ?? code
}

/** 진입 경로 (`entry.type`) */
export function entryLabel(report: BuilderReport) {
  return report.entry.type === 'incident' ? '모니터링 알림' : '개발자 SQL 점검'
}

/** 자동 감지된 장애 보고서의 요청자 사번. 직원이 아니라 백엔드가 기록한 값이다 */
export const SYSTEM_EMPLOYEE_NO = 'system'

/**
 * 사람 이름만. 이름이 없을 때를 함께 다룬다(#138)
 * - 요청자 자체가 없음 → `—`
 * - 자동 감지(`employeeNo: 'system'`) → `자동 감지`
 * - 이름 없음(직원 정보가 지워짐) → 사번
 */
export function personName(person: ReportPerson | null | undefined) {
  if (!person) return '—'
  if (person.employeeNo === SYSTEM_EMPLOYEE_NO) return '자동 감지'
  return person.name || person.employeeNo || '—'
}

/** DEVELOPER는 개발자로 표시한다. 사람 이름과 짧은 직무: `사용자(BE)`, `사용자(DBA)`. 직무가 없으면 이름만 (`personName`) */
export function personLabel(person: ReportPerson | null | undefined) {
  const name = personName(person)
  if (!person?.name || person.employeeNo === SYSTEM_EMPLOYEE_NO) return name
  const role = ROLE_LABELS[person.role ?? ''] ?? person.role?.replace(/\s*개발자$/, '')
  return role ? `${name}(${role})` : name
}

/** 이름 뒤 주격 조사. 받침이 있으면 `이`, 없으면 `가` */
export function subjectParticle(name: string) {
  const code = name.charCodeAt(name.length - 1) - 0xac00
  return code >= 0 && code < 11172 && code % 28 === 0 ? '가' : '이'
}

/** 대상 DB: `tpcds, PostgreSQL 17` */
export function targetLabel({ target }: ReportDetail['meta']) {
  return target.serverVersion ? `${target.name}, PostgreSQL ${target.serverVersion}` : target.name
}

/** 제목 아래 한 줄: 누가 언제 요청(내보냄), 대상 DB, 요청한 뒤에는 진입 경로까지 */
export function reportByline({ meta, report }: ReportDetail) {
  const at = formatDateTime(meta.requestedAt ?? meta.createdAt)
  const verb = meta.requestedAt ? '요청' : '내보냄'
  const by = meta.requester
    ? meta.requester.employeeNo === SYSTEM_EMPLOYEE_NO
      ? '자동 감지로 '
      : meta.requester.name
        ? `${personLabel(meta.requester)}${subjectParticle(personName(meta.requester))} `
        : // 이름이 없으면 사번만 남는다. 사번에는 주격 조사를 붙이지 않는다 (#145)
          `${personName(meta.requester)} · `
    : ''
  return [
    `${by}${at}에 ${verb}`,
    targetLabel(meta),
    ...(meta.requestedAt ? [entryLabel(report)] : []),
  ]
}

/** 가장 최근의 DBA 결정. 요청·요청 취소는 결정이 아니다 */
export function lastDecision(decisions: ReportDecision[]) {
  return decisions.findLast((item) => item.choice !== 'REQUEST' && item.choice !== 'CANCEL') ?? null
}

/** 보고서가 다루는 원본 SQL */
export function originalSql(report: BuilderReport) {
  return report.rewrite.original_sql ?? report.subject.queries[0]?.sql ?? ''
}

/** 선행 진단이 정한 다음 경로 (`next_route`) */
export const NEXT_ROUTE_LABELS: Record<NonNullable<BuilderReport['next_route']>, string> = {
  tuning_agent: 'SQL 재작성 대상',
  ops_report: '운영 조치(인덱스·통계·설정) 먼저',
  human_review: '사람이 검토해야 함',
  closed: '문제 없음',
}

/** 병목 신호 코드 → 한국어 (SQL 분석 화면과 같은 문구) */
export function signalLabel(code: string | null) {
  if (!code) return null
  return warningLabel(code)
}

/**
 * 화면에 보이는 보고서 번호. `reportId`는 UUID라 보여 주지 않고 `displayNo`(예: `RPT-1124-015`)를 쓴다.
 * 내보내기 전이라 번호가 없으면 `번호 없음`.
 */
export function reportNumber(displayNo: string | null | undefined) {
  return displayNo || '번호 없음'
}
