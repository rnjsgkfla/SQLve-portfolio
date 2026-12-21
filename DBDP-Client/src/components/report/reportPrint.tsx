import { TIME_BAR_COLOR } from './reportChart'
import type { ReactNode } from 'react'

import type { ReportDetail } from '@/api/report'
import { cn } from '@/lib/utils'

import {
  affectedQueries,
  axisFacts,
  bottleneckRelations,
  bottleneckRows,
  caseAside,
  caseFacts,
  causeFacts,
  cautions,
  diagnosisAgent,
  diagnosisLead,
  evidenceRows,
  type Fact,
  methodFacts,
  nextSteps,
  noteFacts,
  observationFacts,
  opsActionFacts,
  parameterFact,
  tableRows,
  timeComparison,
  verificationFacts,
} from './reportFacts'
import {
  CHOICE_LABELS,
  DASH,
  formatDateTime,
  formatMs,
  formatShortDateTime,
  lastDecision,
  missingLabel,
  personLabel,
  reduction,
  reportByline,
  reportNumber,
  STATUS_META,
  type Tone,
} from './reportFormat'
import { SQL_MARK, SqlText } from './reportSql'
import type { DiffRow } from './sqlDiff'
import { compareSql, plainSql } from './sqlNotes'

/*
 * PDF 색. 화면과 같은 토큰을 쓰고, 종이에서도 상태가 구분되게 판정 글자에 색을 입힌다.
 * 통과·승인은 초록, 문제는 빨강, 주의는 주황, 없음·미수집은 회색이다.
 */
const TONE: Record<Tone, string> = {
  good: 'text-state-good-text',
  bad: 'text-result-bad-text',
  warn: 'text-result-warn-text',
  muted: 'text-result-label',
  plain: 'text-result-ink',
}

function PrintSection({
  title,
  aside,
  breakable = false,
  children,
}: {
  title: string
  aside?: string | null
  /** 긴 SQL이나 표처럼 여러 쪽에 걸칠 수 있는 구역. 통째로 다음 쪽에 밀면 앞쪽이 비어 버린다 */
  breakable?: boolean
  children: ReactNode
}) {
  return (
    <section className={cn('mt-4', !breakable && 'break-inside-avoid')}>
      <header className="mb-1.5 flex break-after-avoid items-baseline justify-between border-b-2 border-brand pb-1">
        <h2 className="text-[12px] font-bold text-brand-strong">{title}</h2>
        {aside && <span className="text-[9px] text-result-label">{aside}</span>}
      </header>
      {children}
    </section>
  )
}

/** 이름 | 값 … 판정. 판정은 오른쪽 끝에 색으로 적는다 */
function PrintFacts({ facts }: { facts: Fact[] }) {
  return (
    <dl>
      {facts.map((fact) => (
        <div
          key={fact.key ?? fact.label}
          className="flex gap-2.5 border-b border-line py-[3px] last:border-b-0"
        >
          <dt className="w-[74px] shrink-0 text-result-label">{fact.label}</dt>
          <dd className="flex min-w-0 flex-1 justify-between gap-3">
            <span className={cn(fact.missing && 'text-result-label', fact.mono && 'font-mono')}>
              {fact.value}
            </span>
            {fact.verdict && (
              <span className={cn('shrink-0 font-semibold', TONE[fact.verdict.tone])}>
                {fact.verdict.text}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * 판정이 먼저인 칸 (화면의 `FactStrip`과 같은 읽는 순서): 이름, 판정, 그렇게 본 이유, 근거 번호.
 * 검증 결과와 진단 결과에 쓴다.
 */
function PrintStrip({ facts, columns = 4 }: { facts: Fact[]; columns?: 4 | 6 }) {
  return (
    <dl className={cn('grid gap-x-4 gap-y-2', columns === 6 ? 'grid-cols-6' : 'grid-cols-4')}>
      {facts.map((fact) => {
        const main = fact.missing ? DASH : (fact.verdict?.text ?? fact.value)
        const sub = fact.missing ? fact.verdict?.text : fact.verdict ? fact.value : undefined
        const tone = fact.missing
          ? 'text-result-label'
          : fact.verdict
            ? TONE[fact.verdict.tone]
            : 'text-result-ink'
        return (
          <div key={fact.key ?? fact.label} className="min-w-0 border-t border-line pt-1">
            <dt className="text-[9px] text-result-label">{fact.label}</dt>
            <dd className="break-words">
              <span className={cn('block text-[11px] font-semibold', tone)}>{main}</span>
              {sub && sub !== DASH && <span className="block text-result-label">{sub}</span>}
              {fact.refs && (
                <span className="block text-[9px] text-result-label">
                  근거 {fact.refs.join(', ')}
                </span>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

/** 표. 비어 있으면 머리줄 아래에 `-` 한 줄을 둔다 */
function PrintTable<Row extends object>({
  columns,
  rows,
}: {
  columns: { key: keyof Row & string; label: string; className?: string; right?: boolean }[]
  rows: Row[]
}) {
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="bg-result-subtle text-[9px] text-result-label">
          {columns.map((column) => (
            <th
              key={column.key}
              className={cn(
                'px-1.5 py-1 text-left font-medium',
                column.right && 'text-right',
                column.className,
              )}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={columns.length} className="px-1.5 py-1 text-result-label">
              {DASH}
            </td>
          </tr>
        ) : (
          rows.map((row, index) => (
            <tr key={index} className="break-inside-avoid border-b border-line">
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(
                    'px-1.5 py-1 align-top',
                    column.right && 'text-right tabular-nums',
                    column.className,
                  )}
                >
                  {String(row[column.key])}
                </td>
              ))}
            </tr>
          ))
        )}
      </tbody>
    </table>
  )
}

function PrintTime({ detail }: { detail: ReportDetail }) {
  const { note, bars, missing, remarks } = timeComparison(detail, reduction)
  const max = Math.max(...bars.map((bar) => bar.ms), 1)
  return (
    <div>
      <p className="text-[9px] text-result-label">
        <span className="font-medium">실행시간</span> {note}
      </p>
      {missing && <p className="mt-1.5 text-result-label">{`${DASH} ${missing}`}</p>}
      {bars.map((bar) => (
        <div key={bar.label} className="mt-1.5 flex items-center gap-2">
          <span className="w-[38px] shrink-0 text-result-label">{bar.label}</span>
          <span className="w-[150px] shrink-0">
            <span
              className={cn('block h-[12px] min-w-px', TIME_BAR_COLOR[bar.kind])}
              style={{ width: `${(bar.ms / max) * 100}%` }}
            />
          </span>
          <span className="font-mono text-[11px] font-semibold whitespace-nowrap">
            {formatMs(bar.ms)}
          </span>
          {bar.tags?.map((tag) => (
            <span key={tag.text} className={cn('font-semibold whitespace-nowrap', TONE[tag.tone])}>
              {tag.text}
            </span>
          ))}
        </div>
      ))}
      {remarks.length > 0 && (
        <p className="mt-1.5 text-[9px] text-result-label">{remarks.join('. ')}</p>
      )}
    </div>
  )
}

/** 요약: 병목 진단 문장, 판정과 이유, 진단 에이전트, 실행시간, 결정 전에 볼 것 (화면 맨 위 카드와 같다) */
function PrintSummary({ detail }: { detail: ReportDetail }) {
  const { headline, missing, route, reasons } = diagnosisLead(detail)
  const items = cautions(detail)
  const cautionLabel = detail.report.rewrite.candidate ? '승인 전 확인' : '결정 전 확인'
  return (
    <section className="mt-3.5 break-inside-avoid rounded-sm bg-brand-surface px-3.5 py-3">
      <h2 className="text-[11px] font-semibold text-brand-strong">병목 진단</h2>
      <p className={cn('mt-0.5 text-[15px] leading-snug', !headline && 'text-result-label')}>
        {headline ?? DASH}
        {missing && <span className="ml-1.5 text-[10px] text-result-label">{missing}</span>}
      </p>
      <div className="mt-2.5 grid grid-cols-2 gap-6">
        <dl>
          <div className="flex gap-2.5 py-[3px]">
            <dt className="w-[52px] shrink-0 text-result-label">판정</dt>
            <dd>
              <span className={cn('font-semibold', !route && 'text-result-label')}>
                {route ?? DASH}
              </span>
              {reasons.map((text) => (
                <span key={text} className="block text-result-label">
                  {text}
                </span>
              ))}
            </dd>
          </div>
          <div className="flex gap-2.5 py-[3px]">
            <dt className="w-[52px] shrink-0 text-result-label">진단</dt>
            <dd className="text-result-label">{diagnosisAgent(detail)}</dd>
          </div>
        </dl>
        <PrintTime detail={detail} />
      </div>
      <p className="mt-2.5 flex gap-2.5 border-t border-brand-subtle pt-2">
        <span className="w-[52px] shrink-0 text-result-label">{cautionLabel}</span>
        {items.length === 0 ? (
          <span className="text-result-label">없음</span>
        ) : (
          <span className="flex flex-wrap gap-x-4 gap-y-0.5 font-medium">
            {items.map((item) => (
              <span key={item.text}>{item.text}</span>
            ))}
          </span>
        )}
      </p>
    </section>
  )
}

function PrintLine({
  line,
  side,
  marks,
}: {
  line: DiffRow['left']
  side: 'left' | 'right'
  marks?: string[]
}) {
  const changed = line !== null && line.kind !== 'same'
  return (
    <div
      className={cn(
        'grid min-h-4 grid-cols-[18px_14px_minmax(0,1fr)] pr-1.5 font-mono text-[9px] leading-4',
        !line && 'bg-result-subtle',
        changed && (side === 'left' ? 'bg-diff-del-bg' : 'bg-diff-add-bg'),
      )}
    >
      <span className="text-right text-[8px] text-result-label">{line?.no}</span>
      <span
        className={cn(
          'text-center font-medium',
          side === 'left' ? 'text-result-bad-text' : 'text-state-good-text',
        )}
      >
        {changed && (side === 'left' ? '−' : '+')}
      </span>
      <span className="break-words whitespace-pre-wrap">
        {line && <SqlText text={line.text} marks={marks} />}
      </span>
    </div>
  )
}

/** SQL 아래 한 줄: 칠한 것이 무엇인지 (화면의 `MarkLegend`와 같다) */
function PrintMarkLegend({ marks }: { marks: string[] }) {
  if (marks.length === 0) return null
  return (
    <p className="mt-1 text-[9px] text-result-label">
      <span aria-hidden className={cn('mr-1 inline-block size-2 align-middle', SQL_MARK)} />
      병목 테이블 <span className="font-mono">{marks.join(', ')}</span>
    </p>
  )
}

function CompareSection({ detail, title }: { detail: ReportDetail; title: string }) {
  const data = compareSql(detail)
  if (!data) return null
  const marks = bottleneckRelations(detail.report)
  return (
    <PrintSection title={title} aside={`삭제 ${data.removed}줄, 추가 ${data.added}줄`} breakable>
      {/* 화면과 같이 변경 이유를 SQL보다 먼저 읽게 한다 */}
      <div className="mb-1.5">
        <PrintFacts
          facts={[{ label: '변경 이유', value: data.reason ?? DASH, missing: !data.reason }]}
        />
      </div>
      <div className="border border-line">
        <div className="grid grid-cols-2 border-b border-line bg-result-subtle text-[9px] text-result-label">
          <span className="px-2 py-1">현재 SQL</span>
          <span className="border-l border-line px-2 py-1">재작성 SQL, {data.label}</span>
        </div>
        {data.rows.map((row, index) => (
          <div key={index} className="grid break-inside-avoid grid-cols-2">
            <PrintLine line={row.left} side="left" marks={marks} />
            <div className="border-l border-line">
              <PrintLine line={row.right} side="right" />
            </div>
          </div>
        ))}
      </div>
      <PrintMarkLegend marks={marks} />
    </PrintSection>
  )
}

function CurrentSqlSection({ detail, title }: { detail: ReportDetail; title: string }) {
  const marks = bottleneckRelations(detail.report)
  return (
    <PrintSection title={title} breakable>
      <div className="border border-line py-0.5">
        {plainSql(detail).map((row, index) => (
          <PrintLine key={index} line={row.left} side="left" marks={marks} />
        ))}
      </div>
      <PrintMarkLegend marks={marks} />
    </PrintSection>
  )
}

/** 요청 메모와 결정 기록 줄 */
function RecordRows({ detail }: { detail: ReportDetail }) {
  const { meta, decisions } = detail
  const decided = lastDecision(decisions)
  const rows: { label: string; value: string; at: string; tone?: Tone }[] = []
  if (meta.requestedAt) {
    rows.push({ label: '요청 메모', value: meta.requestMemo ?? '메모 없음', at: meta.requestedAt })
  }
  if (decided) {
    rows.push({
      label: '결정',
      value: `${CHOICE_LABELS[decided.choice]}, ${personLabel(decided.actor)}: ${decided.comment ?? '코멘트 없음'}`,
      at: decided.decidedAt,
    })
  }
  if (rows.length === 0) return null
  return (
    <dl className="mt-3">
      {rows.map((row) => (
        <div key={row.label} className="flex gap-3 border-t border-line py-1.5">
          <dt className="w-[60px] shrink-0 text-result-label">{row.label}</dt>
          <dd className="flex min-w-0 flex-1 justify-between gap-3">
            <span className="font-medium">{row.value}</span>
            <span className="shrink-0 font-mono text-[9px] text-result-label">
              {formatShortDateTime(row.at)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** 영향받는 기존 쿼리. 후보 있음·없음 PDF가 같이 쓴다(#114) */
function PrintAffected({ detail }: { detail: ReportDetail }) {
  const { impact } = detail.report
  const queries = affectedQueries(detail)
  const missing = missingLabel(impact.status)
  if (missing || queries.length === 0) {
    return <p className="text-result-label">{missing ?? '영향받는 쿼리 없음'}</p>
  }
  return queries.map((query, index) => (
    <div
      key={index}
      className="flex items-center justify-between gap-3 border-b border-line py-1 last:border-b-0"
    >
      <div>
        <p className="font-medium">{query.name}</p>
        <p className="text-[9px] text-result-label">{query.claim}</p>
      </div>
      <span className={cn('shrink-0 font-semibold', TONE[query.verdict.tone])}>
        {query.verdict.text}
      </span>
    </div>
  ))
}

const BOTTLENECK_COLUMNS = [
  { key: 'node', label: '노드', className: 'w-[30px] font-mono' },
  { key: 'location', label: '위치', className: 'w-[26%] font-mono' },
  { key: 'signal', label: '신호', className: 'w-[16%]' },
  { key: 'basis', label: '기준', className: 'w-[30px]' },
  { key: 'claim', label: '설명' },
  { key: 'refs', label: '근거', className: 'w-[44px]' },
] as const

const TABLE_COLUMNS = [
  { key: 'name', label: '테이블', className: 'font-mono' },
  { key: 'rows', label: '행 수', className: 'font-mono', right: true },
  { key: 'size', label: '크기', className: 'w-[56px] font-mono', right: true },
] as const

const EVIDENCE_COLUMNS = [
  { key: 'ref', label: '번호', className: 'w-[28px] font-mono' },
  { key: 'source', label: '출처', className: 'w-[56px] whitespace-nowrap' },
  { key: 'claim', label: '확인한 내용' },
  {
    key: 'observedAt',
    label: '관측 시각',
    className: 'w-[96px] whitespace-nowrap font-mono text-[9px]',
    right: true,
  },
] as const

/** 구역 하나. 번호는 실제로 그리는 구역만 차례로 단다 */
interface Part {
  title: string
  aside?: string | null
  breakable?: boolean
  /** 번호를 받아 그린다. SQL처럼 자기 제목 줄을 직접 그리는 구역에 쓴다 */
  render?: (title: string) => ReactNode
  body?: ReactNode
  /** 바로 앞 구역과 좌우로 나란히 둔다 */
  pairWithPrevious?: boolean
}

function parts(detail: ReportDetail): Part[] {
  const { report } = detail
  const hasCandidate = report.rewrite.candidate !== null
  const cause = causeFacts(report)
  const ops = opsActionFacts(report)
  const notes = noteFacts(report)
  const list: (Part | null)[] = [
    hasCandidate
      ? { title: '검증 결과', body: <PrintStrip facts={verificationFacts(detail)} /> }
      : null,
    hasCandidate
      ? { title: 'SQL 변경', render: (title) => <CompareSection detail={detail} title={title} /> }
      : null,
    cause ? { title: '원인', body: <PrintFacts facts={cause} /> } : null,
    {
      title: '진단 결과',
      body: (
        <>
          <PrintStrip facts={axisFacts(detail)} />
          <p className="mt-2 mb-0.5 text-[9px] font-medium text-result-label">관측값</p>
          <PrintStrip facts={observationFacts(detail)} columns={6} />
        </>
      ),
    },
    {
      title: '병목',
      aside: bottleneckRows(report).length > 0 ? `${bottleneckRows(report).length}곳` : null,
      breakable: true,
      body: <PrintTable columns={[...BOTTLENECK_COLUMNS]} rows={bottleneckRows(report)} />,
    },
    hasCandidate
      ? null
      : {
          title: '현재 SQL',
          render: (title) => <CurrentSqlSection detail={detail} title={title} />,
        },
    hasCandidate
      ? {
          title: '참고한 튜닝 사례',
          aside: [report.rewrite.candidate?.case_id, caseAside(detail)].filter(Boolean).join(', '),
          body:
            caseFacts(detail).length > 0 ? (
              <PrintFacts facts={caseFacts(detail)} />
            ) : (
              <p className="text-result-label">사례 번호만 있고 상세는 찾지 못함</p>
            ),
        }
      : null,
    {
      title: '영향받는 기존 쿼리',
      body: <PrintAffected detail={detail} />,
      pairWithPrevious: hasCandidate,
    },
    // 화면과 같이 AI가 낸 제안이라는 것을 제목 줄에 적는다. DBA가 그대로 적용하지 않게 한다
    ops
      ? {
          title: '권장 조치',
          aside: 'AI 제안, 적용 전 검토 필요',
          body: <PrintFacts facts={ops} />,
        }
      : null,
    hasCandidate
      ? null
      : {
          title: '다음 단계',
          body: <PrintFacts facts={nextSteps(report)} />,
          pairWithPrevious: !ops,
        },
    {
      title: '분석 대상',
      body: (
        <>
          <PrintTable columns={[...TABLE_COLUMNS]} rows={tableRows(report)} />
          <PrintFacts facts={[parameterFact(report)]} />
        </>
      ),
    },
    {
      title: '근거',
      breakable: true,
      // 확인한 내용이 길어 반 폭이면 줄이 많이 꺾인다. 근거는 한 줄을 다 쓴다
      body: <PrintTable columns={[...EVIDENCE_COLUMNS]} rows={evidenceRows(report)} />,
    },
    {
      title: '확인하지 못한 항목과 권고',
      body:
        notes.length > 0 ? (
          <PrintFacts facts={notes} />
        ) : (
          <p className="text-result-label">{DASH}</p>
        ),
    },
  ]
  return list.filter((part) => part !== null)
}

function renderPart(part: Part, number: number) {
  const title = `${number}. ${part.title}`
  if (part.render) return part.render(title)
  return (
    <PrintSection title={title} aside={part.aside} breakable={part.breakable}>
      {part.body}
    </PrintSection>
  )
}

/** 구역을 번호 순서로 그리고, `pairWithPrevious`인 구역은 앞 구역과 두 칸으로 나란히 둔다 */
function PrintBody({ detail }: { detail: ReportDetail }) {
  const list = parts(detail)
  const rows: { part: Part; number: number }[][] = []
  list.forEach((part, index) => {
    const item = { part, number: index + 1 }
    const last = rows.at(-1)
    if (part.pairWithPrevious && last?.length === 1) last.push(item)
    else rows.push([item])
  })
  return rows.map((row) =>
    row.length === 2 ? (
      <div key={row[0].number} className="grid grid-cols-2 gap-6">
        {row.map(({ part, number }) => (
          <div key={number}>{renderPart(part, number)}</div>
        ))}
      </div>
    ) : (
      <div key={row[0].number}>{renderPart(row[0].part, row[0].number)}</div>
    ),
  )
}

/** 약관처럼 작게 적는 유의사항. 번호를 이어서 두 열로 나눈다 */
function FinePrint({ hasCandidate }: { hasCandidate: boolean }) {
  const facts = methodFacts(hasCandidate)
  const half = Math.ceil(facts.length / 2)
  return (
    <div className="border-t border-line pt-1 text-[7px] leading-[1.35] text-result-label">
      <p className="text-[7.5px] font-semibold">※ 유의사항</p>
      <div className="mt-1 grid grid-cols-2 gap-4">
        {[facts.slice(0, half), facts.slice(half)].map((column, index) => (
          <div key={index}>
            {column.map((fact, order) => (
              <p key={fact.label}>
                {index * half + order + 1}) {fact.label}: {fact.value}
              </p>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * PDF로 저장할 A4 문서. 화면과 같은 값을 같은 순서로 담는다: 맨 위 요약(병목 진단, 판정, 실행시간,
 * 결정 전에 볼 것), 그다음 화면 본문 구역. 버튼·입력은 없고 요청 메모와 결정은 기록 줄로 남는다.
 * 색은 화면 토큰을 쓴다(브랜드 색 제목, 판정 색, SQL 삭제·추가 바탕). 인쇄하는 동안에만 그린다(`usePrinting`).
 */
export function ReportPrint({ detail, printedAt }: { detail: ReportDetail; printedAt: string }) {
  const { meta, report } = detail
  const hasCandidate = report.rewrite.candidate !== null
  const status = STATUS_META[meta.status]
  return (
    // 한 쪽이 다 차지 않아도 유의사항이 맨 아래에 오도록 A4 본문 높이를 채운다
    <article
      aria-label="보고서 인쇄 문서"
      className="hidden min-h-[268mm] flex-col justify-between bg-white text-[10px] leading-[1.45] text-result-ink print:flex"
    >
      <div>
        <header className="flex items-baseline justify-between border-b-2 border-brand pb-2">
          <span className="font-medium">
            <span className="font-bold text-brand">SQLve</span>&nbsp; AI 튜닝 확인 리포트
          </span>
          <span className="font-mono text-result-label">{reportNumber(meta.displayNo)}</span>
        </header>
        <div className="mt-3.5 flex items-baseline gap-2.5">
          <h1 className="text-[20px] font-bold">{meta.title}</h1>
          <span className={cn('text-[12px] font-semibold', TONE[status.tone])}>{status.label}</span>
        </div>
        <p className="flex gap-3 text-result-label">
          {reportByline(detail).map((text) => (
            <span key={text}>{text}</span>
          ))}
        </p>
        <RecordRows detail={detail} />
        <PrintSummary detail={detail} />
        <PrintBody detail={detail} />
      </div>
      <footer className="mt-6 break-inside-avoid">
        <FinePrint hasCandidate={hasCandidate} />
        <p className="mt-2.5 border-t border-line pt-2 text-[9px] text-result-label">
          {formatDateTime(printedAt)} 출력
        </p>
      </footer>
    </article>
  )
}
