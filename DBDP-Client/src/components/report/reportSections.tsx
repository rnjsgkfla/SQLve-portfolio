import { ChevronDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ReportDetail } from '@/api/report'
import { HighlightedSql } from '@/components/common/highlightedSql'

import {
  type AffectedQuery,
  affectedQueries,
  axisFacts,
  type BottleneckRow,
  bottleneckRelations,
  bottleneckRows,
  caseAside,
  caseFacts,
  causeFacts,
  type EvidenceRow,
  evidenceRows,
  methodFacts,
  nextSteps,
  noteFacts,
  observationFacts,
  opsActionFacts,
  parameterFact,
  type TableRow,
  tableRows,
} from './reportFacts'
import { DASH, missingLabel, shownReason } from './reportFormat'
import {
  FactList,
  FactStrip,
  ReportSection,
  ReportTable,
  type TableColumn,
  Tally,
  ToneIcon,
  Verdict,
} from './reportParts'
import { SqlCompare, SqlPlain, SQL_MARK } from './reportSql'
import { compareSql, plainSql } from './sqlNotes'

/**
 * 보고서 본문 구역들.
 * 값은 모두 Report Builder JSON(`report`)에서 읽는다. 값이 없는 자리는 숨기지 않고 `-`로 적는다.
 */

/** 후보 있음: 변경 이유를 먼저 읽고, 그 아래에서 현재 SQL과 재작성 SQL을 비교한다 */
function SqlChangeSection({ detail }: { detail: ReportDetail }) {
  const data = compareSql(detail)
  if (!data) return null
  const marks = bottleneckRelations(detail.report)
  return (
    <ReportSection
      title="SQL 변경"
      after={
        <span className="flex gap-2.5 font-mono text-[13px] font-medium">
          <span className="text-result-bad-text">−{data.removed}</span>
          <span className="text-state-good-text">+{data.added}</span>
        </span>
      }
    >
      <dl className="mb-4 flex gap-3 text-[13px] leading-[22px]">
        <dt className="w-14 shrink-0 text-result-label">변경 이유</dt>
        <dd className={cn('min-w-0', data.reason ? 'text-result-ink' : 'text-result-label')}>
          {data.reason ?? DASH}
        </dd>
      </dl>
      <SqlCompare data={data} marks={marks} />
      <MarkLegend marks={marks} />
    </ReportSection>
  )
}

/**
 * SQL 아래 한 줄: 칠한 것이 무엇인지. 병목은 실행계획 노드 기준이라 줄을 가리키지 못하고,
 * 그 노드가 읽는 테이블 이름만 가리킨다. 같은 테이블이 여러 번 나오면 모두 칠해진다.
 */
function MarkLegend({ marks }: { marks: string[] }) {
  if (marks.length === 0) return null
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs text-result-label">
      <span aria-hidden className={cn('inline-block size-3', SQL_MARK)} />
      병목 테이블 <span className="font-mono">{marks.join(', ')}</span>
    </p>
  )
}

/** 현재 SQL (후보 없음). 병목 노드가 읽는 테이블을 칠한다 */
function CurrentSqlSection({ detail }: { detail: ReportDetail }) {
  const marks = bottleneckRelations(detail.report)
  return (
    <ReportSection title="현재 SQL">
      <SqlPlain rows={plainSql(detail)} marks={marks} />
      <MarkLegend marks={marks} />
    </ReportSection>
  )
}

/** 참고한 튜닝 사례. 상세는 백엔드가 사례 저장소에서 읽어 붙인다 (`caseDetail`) */
function CaseSection({ detail }: { detail: ReportDetail }) {
  const candidate = detail.report.rewrite.candidate
  if (!candidate) return null
  const facts = caseFacts(detail)
  return (
    <ReportSection
      compact
      title="참고한 튜닝 사례"
      after={<span className="font-mono text-xs text-result-label">{candidate.case_id}</span>}
      aside={caseAside(detail)}
    >
      {facts.length > 0 ? (
        <FactList facts={facts} ruled />
      ) : (
        <p className="py-1 text-[13px] text-result-label">사례 번호만 있고 상세는 찾지 못함</p>
      )}
    </ReportSection>
  )
}

/** 영향받는 기존 쿼리 */
function AffectedSection({ detail }: { detail: ReportDetail }) {
  const { impact } = detail.report
  const missing = missingLabel(impact.status)
  const queries = affectedQueries(detail)
  return (
    <ReportSection
      id="affected"
      title="영향받는 기존 쿼리"
      after={!missing && <Tally items={queries.map((query) => query.verdict)} unit="건" />}
    >
      {missing || queries.length === 0 ? (
        <p className="rounded-md bg-result-tint px-4 py-3 text-[13px] text-result-label">
          {missing ?? '영향받는 쿼리 없음'}
          {shownReason(impact.reason) && `. ${shownReason(impact.reason)}`}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {queries.map((query, index) => (
            <AffectedRow key={index} query={query} />
          ))}
        </ul>
      )}
    </ReportSection>
  )
}

/** 영향받는 쿼리 한 줄(옅은 회색 판). 이름·설명을 먼저 보이고, 누르면 원문을 그 자리에서 펼친다 */
function AffectedRow({ query }: { query: AffectedQuery }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="rounded-md bg-result-tint px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-result-ink">
            <span className="truncate">{query.name}</span>
            {query.sqlBadge && (
              <span className="shrink-0 text-xs font-normal text-result-label">
                {query.sqlBadge}
              </span>
            )}
          </p>
          {query.claim && <p className="mt-0.5 text-[13px] text-result-label">{query.claim}</p>}
          {query.sql ? (
            // 같은 자리의 "원문 없음"(회색 글자)과 구분되게, 누를 수 있는 글자는 파란 밑줄 링크로 둔다
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="mt-1.5 flex items-center gap-0.5 rounded-xs text-xs font-medium text-result-pick-text underline decoration-current/40 underline-offset-4 hover:decoration-current focus-visible:ring-2 focus-visible:ring-result-pick focus-visible:outline-none"
            >
              {open ? '원문 접기' : '원문 보기'}
              <ChevronDown
                aria-hidden
                strokeWidth={2.25}
                className={cn('size-3.5 transition-transform', open && 'rotate-180')}
              />
            </button>
          ) : (
            <p className="mt-1 text-xs text-result-label">원문 없음(최근 7일 실행 기록 없음)</p>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-1">
          <ToneIcon tone={query.verdict.tone} />
          <Verdict tone={query.verdict.tone}>{query.verdict.text}</Verdict>
        </span>
      </div>
      {open && query.sql && (
        <pre className="mt-2 overflow-x-auto rounded-md border border-result-line bg-white p-3 text-xs leading-relaxed">
          <HighlightedSql sql={query.sql} />
        </pre>
      )}
    </li>
  )
}

/**
 * 진단 결과: 판단 축 네 칸(상태와 그렇게 본 이유)과, 그 판단의 재료인 관측값 여섯 칸.
 * 상태만 적으면 무엇을 보고 그렇게 판단했는지 알 수 없어, 이유와 근거 번호를 칸마다 붙인다.
 */
function DiagnosisSection({ detail }: { detail: ReportDetail }) {
  // 제목 줄에 판정을 다시 적지 않는다. 바로 아래 칸이 기호와 색으로 같은 말을 한다
  return (
    <ReportSection title="진단 결과">
      <FactStrip facts={axisFacts(detail)} />
      <h3 className="mt-5 mb-2 text-xs font-medium text-result-label">관측값</h3>
      <FactStrip facts={observationFacts(detail)} dense />
    </ReportSection>
  )
}

const BOTTLENECK_COLUMNS: TableColumn<BottleneckRow>[] = [
  { key: 'node', label: '노드', className: 'w-14 font-mono' },
  { key: 'location', label: '위치', className: 'w-[22%] font-mono' },
  { key: 'signal', label: '신호', className: 'w-[15%]' },
  { key: 'basis', label: '기준', className: 'w-14' },
  { key: 'claim', label: '설명' },
  { key: 'refs', label: '근거', className: 'w-20 text-xs', refs: true },
]

/** 병목: 실행계획의 어느 노드가 왜 느린지 */
function BottleneckSection({ detail }: { detail: ReportDetail }) {
  const rows = bottleneckRows(detail.report)
  return (
    <ReportSection title="병목" after={rows.length > 0 && <Count>{rows.length}곳</Count>}>
      <ReportTable columns={BOTTLENECK_COLUMNS} rows={rows} />
    </ReportSection>
  )
}

/** 주원인과 원인 사슬 (모니터링 진단에만 있다) */
function CauseSection({ detail }: { detail: ReportDetail }) {
  const facts = causeFacts(detail.report)
  if (!facts) return null
  return (
    <ReportSection title="원인">
      <FactList facts={facts} ruled />
    </ReportSection>
  )
}

const TABLE_COLUMNS: TableColumn<TableRow>[] = [
  { key: 'name', label: '테이블', className: 'font-mono' },
  { key: 'rows', label: '행 수', className: 'w-28 font-mono', align: 'right' },
  { key: 'size', label: '크기', className: 'w-20 font-mono', align: 'right' },
]

/** 분석 대상: 쿼리가 읽는 테이블과 측정에 쓴 `$n` 값 */
function SubjectSection({ detail }: { detail: ReportDetail }) {
  const rows = tableRows(detail.report)
  return (
    <ReportSection
      compact
      title="분석 대상"
      after={rows.length > 0 && <Count>테이블 {rows.length}개</Count>}
    >
      <ReportTable columns={TABLE_COLUMNS} rows={rows} />
      <div className="mt-3">
        <FactList facts={[parameterFact(detail.report)]} />
      </div>
    </ReportSection>
  )
}

/** 카드 제목 옆 건수 */
function Count({ children }: { children: ReactNode }) {
  return <span className="text-[13px] font-medium text-result-label">{children}</span>
}

const EVIDENCE_COLUMNS: TableColumn<EvidenceRow>[] = [
  { key: 'ref', label: '번호', className: 'w-12 font-mono' },
  { key: 'source', label: '출처', className: 'w-20' },
  { key: 'claim', label: '확인한 내용' },
  { key: 'observedAt', label: '관측 시각', className: 'w-36 font-mono text-xs', align: 'right' },
]

/** 근거: 진단 결과와 병목에 적힌 근거 번호가 가리키는 관측 */
function EvidenceSection({ detail }: { detail: ReportDetail }) {
  const rows = evidenceRows(detail.report)
  return (
    <ReportSection title="근거" after={rows.length > 0 && <Count>{rows.length}건</Count>}>
      <ReportTable columns={EVIDENCE_COLUMNS} rows={rows} rowId={(row) => `evidence-${row.ref}`} />
    </ReportSection>
  )
}

/** 확인하지 못한 항목, 수집 오류, 규칙 권고. 하나도 없으면 `-` 한 줄 */
function NotesSection({ detail }: { detail: ReportDetail }) {
  const facts = noteFacts(detail.report)
  return (
    <ReportSection
      compact
      id="notes"
      title="확인하지 못한 항목과 권고"
      after={<Tally items={facts.map((fact) => ({ text: fact.label, tone: 'plain' as const }))} />}
    >
      {facts.length > 0 ? (
        <FactList facts={facts} ruled labelClassName="w-[76px]" />
      ) : (
        <p className="py-1 text-[13px] text-result-label">-</p>
      )}
    </ReportSection>
  )
}

/**
 * 측정 방식. 접어 두고 누르면 그 자리 아래에 펼친다.
 * 버튼은 자리를 옮기지 않고 글자만 "보기"와 "접기"로 바뀐다. 펼친 뒤 접으려고 버튼을 찾지 않게 한다.
 */
function MethodSection({ hasCandidate }: { hasCandidate: boolean }) {
  const [open, setOpen] = useState(false)
  const facts = methodFacts(hasCandidate)
  const half = Math.ceil(facts.length / 2)
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          className="bg-white"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? '측정 방식 접기' : '측정 방식 보기'}
        </Button>
      </div>
      {open && (
        <ReportSection title="측정 방식">
          <div className="grid gap-x-20 lg:grid-cols-2">
            <FactList facts={facts.slice(0, half)} ruled />
            <FactList facts={facts.slice(half)} ruled />
          </div>
        </ReportSection>
      )}
    </div>
  )
}

/**
 * 권장 조치 (`ops_actions`). 운영 조치 판정의 보고서에서 "제안한 인덱스"가 무엇인지 보여 준다(#108).
 * 해당 없음이면 그리지 않는다.
 */
function OpsActionsSection({ detail }: { detail: ReportDetail }) {
  const facts = opsActionFacts(detail.report)
  if (!facts) return null
  return (
    <ReportSection compact title="권장 조치" aside="AI 제안, 적용 전 검토 필요">
      <FactList facts={facts} ruled />
    </ReportSection>
  )
}

/**
 * 본문 전체. 넓은 화면에서는 왼쪽 본문 열과 오른쪽 참고 열로 나눈다.
 *
 * - SQL 변경(후보가 있을 때): 두 열 위에 전체 폭으로 둔다. 원본과 후보를 나란히 놓는 카드라 본문 열
 *   폭(1280px에서 약 780px)에 넣으면 SQL 한 줄이 2~3줄로 접힌다. 승인할 때 가장 오래 보는 카드다.
 * - 본문 열: 진단과 병목("어디가 왜 느린가")을 먼저 둔다. 검증 결과("믿고 승인해도 되나")는 맨 위
 *   요약 카드에 있다. 영향받는 기존 쿼리는 요약의 `승인 전 확인`에도 걸리는 결정
 *   항목이라 병목(후보 없으면 현재 SQL) 바로 뒤에 둔다. 근거 표는 폭이 필요해 본문 열 끝에 둔다.
 * - 참고 열: 사례, 조치, 분석 대상, 확인하지 못한 항목. 내용이 짧아 좁은 열에 쌓는다.
 *
 * 두 열이 따로 쌓여 카드 높이가 달라도 빈자리가 생기지 않는다. 좁으면 본문 열 아래에 참고 열이 온다.
 */
export function ReportBody({ detail }: { detail: ReportDetail }) {
  const hasCandidate = detail.report.rewrite.candidate !== null
  const stack = 'flex min-w-0 flex-col gap-4'
  return (
    <div className="flex flex-col gap-4">
      {hasCandidate && <SqlChangeSection detail={detail} />}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className={stack}>
          {hasCandidate ? (
            <>
              <CauseSection detail={detail} />
              <DiagnosisSection detail={detail} />
              <BottleneckSection detail={detail} />
            </>
          ) : (
            <>
              {/* 모니터링 진단은 판단 축 대신 주원인을 준다. 있는 쪽을 먼저 읽게 한다 */}
              <CauseSection detail={detail} />
              <DiagnosisSection detail={detail} />
              <BottleneckSection detail={detail} />
              <CurrentSqlSection detail={detail} />
            </>
          )}
          {/* 후보가 없어도 Query Check가 본 기존 쿼리 영향은 있다(#114) */}
          <AffectedSection detail={detail} />
          <EvidenceSection detail={detail} />
          <MethodSection hasCandidate={hasCandidate} />
        </div>
        <div className={stack}>
          <CaseSection detail={detail} />
          <OpsActionsSection detail={detail} />
          {!hasCandidate && (
            <ReportSection compact title="다음 단계">
              <FactList facts={nextSteps(detail.report)} ruled />
            </ReportSection>
          )}
          <SubjectSection detail={detail} />
          <NotesSection detail={detail} />
        </div>
      </div>
    </div>
  )
}
