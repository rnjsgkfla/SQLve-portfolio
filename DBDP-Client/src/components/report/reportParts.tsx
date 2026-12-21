import { Check, Minus, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

import { CARD } from '@/components/common/cardStyles'
import { cn } from '@/lib/utils'

import { DASH, type Tone } from './reportFormat'

/**
 * 보고서 본문의 판정 글자 색. 통과는 초록, 검토·참고는 주황, 문제(초과, 확인 필요)는 빨강이고
 * 나머지는 본문 색이다. 앞에 붙는 기호(`ToneIcon`)는 같은 상태의 색 계열을 쓴다.
 * 글자는 `--color-state-good-text`, `--color-result-warn-text`, `--color-result-bad-text`를 쓴다.
 * 주의 점은 아이콘용 `--color-result-warn`(orange/500), 주의 글자는 orange/700으로 구분한다.
 */
const TONE_TEXT: Record<Tone, string> = {
  good: 'text-state-good-text',
  warn: 'text-result-warn-text',
  bad: 'text-result-bad-text',
  muted: 'text-result-label',
  plain: 'text-result-ink',
}
import type { Fact } from './reportFacts'

/**
 * 본문 구역. 회색 바탕 위의 흰 카드 하나다 (SQL 분석 결과 화면과 같은 카드).
 * 오른쪽 참고 열의 카드(`compact`)는 그림자 없는 옅은 회색 판으로 둬서 본문 카드보다 뒤로 물린다.
 * 카드가 모두 같은 흰 카드면 결정할 때 읽는 카드와 참고로 보는 카드가 구분되지 않는다.
 * 카드가 열 장쯤 쌓여서 제목은 분석 결과 화면(20px)보다 작게 둔다. 맨 위 진단 문장보다 커지지 않게.
 */
export function ReportSection({
  title,
  after,
  aside,
  children,
  className,
  id,
  compact = false,
}: {
  title: string
  /** 오른쪽 참고 열의 카드. 제목과 안쪽 여백을 한 단계 줄여 본문 카드보다 가볍게 둔다 */
  compact?: boolean
  /** 요약의 "결정 전 확인" 줄이 이 구역으로 건너올 때 쓰는 id */
  id?: string
  /** 제목 바로 뒤에 붙는 값 (사례 번호, 줄 수) */
  after?: ReactNode
  /** 오른쪽 끝 설명 */
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      id={id}
      aria-label={title}
      className={cn(
        'min-w-0 scroll-mt-20',
        compact
          ? 'rounded-lg border border-result-line bg-result-tint px-5 pt-4 pb-5'
          : cn(CARD, 'px-7 py-6'),
        className,
      )}
    >
      {/* 참고 카드는 제목(13px)과 옆 값이 같은 크기라, 간격이 좁으면 제목의 일부처럼 붙어 보인다 */}
      <header
        className={cn(
          'mb-4 flex flex-wrap items-baseline gap-y-1',
          compact ? 'gap-x-4' : 'gap-x-2.5',
        )}
      >
        <h2 className={cn('font-bold text-result-ink', compact ? 'text-[13px]' : 'text-base')}>
          {title}
        </h2>
        {after}
        <span className="flex-1" />
        {aside && <span className="text-xs text-result-label">{aside}</span>}
      </header>
      {children}
    </section>
  )
}

/**
 * 카드 제목 옆 결론. 판정을 같은 것끼리 세어 `통과 2 · 참고 1`처럼 적는다.
 * 카드를 읽기 전에 제목 줄만 훑어도 결과를 알 수 있게 한다. 문제(빨강)만 색을 준다.
 */
export function Tally({
  items,
  unit = '',
}: {
  items: { text: string; tone: Tone }[]
  unit?: string
}) {
  const groups = new Map<string, { tone: Tone; count: number }>()
  for (const { text, tone } of items) {
    const group = groups.get(text)
    if (group) group.count += 1
    else groups.set(text, { tone, count: 1 })
  }
  if (groups.size === 0) return null
  return (
    <span className="flex flex-wrap gap-x-2 text-[13px] font-medium">
      {[...groups].map(([text, { tone, count }], index) => (
        <span key={text} className={TALLY_TEXT[tone] ?? 'text-result-label'}>
          {index > 0 && <span className="mr-2 font-normal text-result-muted">·</span>}
          {text} {count}
          {unit}
        </span>
      ))}
    </span>
  )
}

/** 제목 옆 집계의 글자 색. 판정 글자와 같은 색이다 */
const TALLY_TEXT: Partial<Record<Tone, string>> = {
  good: 'text-state-good-text',
  warn: 'text-result-warn-text',
  bad: 'text-result-bad-text',
}

/**
 * 판정 앞 기호. 색을 안 봐도 통과, 문제, 참고, 해당 없음이 구분된다.
 * 참고·검토(`warn`)는 아이콘 대신 서비스 주의 색의 주황 점(orange/500)을 쓴다. 느낌표 원(ⓘ)은 다른 화면에서 도움말 툴팁 표시라,
 * 여기 두면 올려 보면 설명이 뜰 것처럼 읽힌다.
 */
const TONE_ICON: Record<Tone, typeof Check | null> = {
  good: Check,
  bad: TriangleAlert,
  warn: null,
  muted: Minus,
  plain: null,
}

export function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  if (tone === 'warn') {
    return (
      <span
        aria-hidden
        className={cn('flex size-3.5 shrink-0 items-center justify-center', className)}
      >
        <span className="size-2 rounded-full bg-result-warn" />
      </span>
    )
  }
  const Icon = TONE_ICON[tone]
  if (!Icon) return null
  return (
    <Icon
      aria-hidden
      strokeWidth={2.5}
      className={cn(
        'size-3.5 shrink-0',
        tone === 'bad'
          ? 'text-result-bad-text'
          : tone === 'good'
            ? 'text-state-good-text'
            : 'text-result-label',
        className,
      )}
    />
  )
}

/** 판정 글자 (통과, 미수집, 초과 …) */
export function Verdict({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cn('shrink-0 text-[13px] font-medium whitespace-nowrap', TONE_TEXT[tone])}>
      {children}
    </span>
  )
}

/**
 * 이름 | 값 | 판정 목록. 줄 사이에 선을 긋지 않고 간격으로만 나눈다 (분석 결과·대시보드 카드와 같이).
 * `ruled`는 본문 아래쪽 목록처럼 값이 길어 줄이 여러 번 접히는 목록에 쓰며, 줄 간격을 넓힌다.
 */
export function FactList({
  facts,
  ruled = false,
  labelClassName = 'w-28',
}: {
  facts: Fact[]
  ruled?: boolean
  labelClassName?: string
}) {
  return (
    <dl className="text-[13px]">
      {facts.map((fact) => (
        <div key={fact.key ?? fact.label} className={cn('flex gap-3', ruled ? 'py-1.5' : 'py-1')}>
          <dt
            className={cn(
              'shrink-0 text-[13px] leading-5',
              labelClassName,
              fact.labelTone ? cn('font-medium', TONE_TEXT[fact.labelTone]) : 'text-result-label',
            )}
          >
            {fact.label}
          </dt>
          {/* dl 안에는 dt·dd만 둘 수 있어 판정도 dd 안에 넣는다 */}
          <dd className="flex min-w-0 flex-1 justify-between gap-4">
            <span
              className={cn(
                'min-w-0 break-words',
                fact.missing ? 'text-result-label' : 'text-result-ink',
                fact.mono && 'font-mono',
              )}
            >
              {fact.value}
            </span>
            {fact.verdict && <Verdict tone={fact.verdict.tone}>{fact.verdict.text}</Verdict>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * 요약 칸 줄. 칸마다 옅은 회색 판(분석 결과 화면의 `분석 결과` 칸과 같은 모양)에
 * 이름을 위에 작게, 판정(없으면 값)을 크게, 그 근거를 아래에 둔다. 칸 사이에 선을 긋지 않는다.
 * 값이 없는 칸은 `-`를 적고, 영역이 비어 있는 까닭(미수집 …)이 있으면 그 아래에 적는다.
 * `dense`는 숫자 여섯 칸처럼 짧은 값을 한 줄에 늘어놓을 때 쓴다.
 */
export function FactStrip({ facts, dense = false }: { facts: Fact[]; dense?: boolean }) {
  return (
    <dl
      className={cn(
        'grid',
        dense ? 'grid-cols-3 gap-2 lg:grid-cols-6' : 'grid-cols-2 gap-3 lg:grid-cols-4',
      )}
    >
      {facts.map((fact) => {
        const main = fact.missing ? DASH : (fact.verdict?.text ?? fact.value)
        const sub = fact.missing ? fact.verdict?.text : fact.verdict ? fact.value : undefined
        const tone =
          fact.missing || fact.quiet
            ? 'text-result-muted'
            : fact.verdict
              ? TONE_TEXT[fact.verdict.tone]
              : 'text-result-ink'
        return (
          <div
            key={fact.key ?? fact.label}
            className={cn(
              'min-w-0 rounded-md bg-result-tint',
              dense ? 'px-3.5 py-3' : 'px-4 py-3.5',
            )}
          >
            <dt className="text-xs text-result-label">{fact.label}</dt>
            <dd className={cn('break-words', dense ? 'mt-0.5' : 'mt-1')}>
              <span
                className={cn(
                  'flex items-center gap-1.5 font-semibold',
                  dense ? 'text-[15px] leading-5' : 'text-[17px] leading-6',
                  fact.quiet && 'font-normal',
                  tone,
                )}
              >
                {!fact.missing && fact.verdict && <ToneIcon tone={fact.verdict.tone} />}
                {main}
              </span>
              {sub && sub !== DASH && (
                <span className="mt-0.5 block text-xs leading-5 text-result-label">{sub}</span>
              )}
              {fact.refs && (
                <span className="mt-1 block text-xs text-result-label">
                  근거 <RefLinks refs={fact.refs} />
                </span>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

/** 근거 번호(e1, e2). 누르면 근거 표의 그 줄로 내려간다 */
export function RefLinks({ refs }: { refs: string[] }) {
  return refs.map((ref, index) => (
    <span key={ref} className="font-mono">
      {index > 0 && ', '}
      <a
        href={`#evidence-${ref}`}
        className="underline decoration-ink-tertiary underline-offset-2 hover:text-result-ink hover:decoration-ink"
      >
        {ref}
      </a>
    </span>
  ))
}

export interface TableColumn<Row> {
  key: keyof Row & string
  label: string
  /** 칸 너비와 글자 모양 (예: `w-16 font-mono`) */
  className?: string
  /** 값이 근거 번호 목록(`e1, e2`)이면 링크로 그린다 */
  refs?: boolean
  /** 숫자 칸은 오른쪽으로 맞춰 자릿수를 비교하기 쉽게 한다 */
  align?: 'right'
}

/**
 * 표 (병목, 대상 테이블, 근거). 분석 결과의 후보 표처럼 머리글 아래에만 선을 긋고, 줄 사이는 옅은 선으로
 * 나눈다. 줄이 하나도 없으면 모든 칸이 `-`인 한 줄을 그린다.
 * 비어 있다는 사실도 보고서의 내용이라 구역을 숨기지 않는다.
 */
export function ReportTable<Row extends Record<keyof Row, string>>({
  columns,
  rows,
  rowId,
}: {
  columns: TableColumn<Row>[]
  rows: Row[]
  /** 줄의 id. 근거 번호 링크가 내려올 자리 */
  rowId?: (row: Row) => string
}) {
  const empty = Object.fromEntries(columns.map((column) => [column.key, DASH])) as Row
  const shown = rows.length > 0 ? rows : [empty]
  return (
    // 칸마다 좌우 12px를 두고 표를 그만큼 양옆으로 넓힌다. 글자는 카드 제목과 맞고, 근거 번호로 내려와
    // 칠해지는 줄 바탕은 글자보다 넓게 깔린다 (대시보드 쿼리 목록과 같은 방식)
    <div className="-mx-3 overflow-x-auto">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  'border-b border-line px-3 pb-2 text-xs font-medium whitespace-nowrap text-result-muted',
                  column.align === 'right' && 'text-right',
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, index) => (
            <tr
              key={index}
              id={rows.length > 0 ? rowId?.(row) : undefined}
              className="scroll-mt-24 border-t border-result-line first:border-t-0 target:bg-brand-surface"
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(
                    'px-3 py-2.5 align-top leading-5 break-words',
                    row[column.key] === DASH ? 'text-result-label' : 'text-result-ink',
                    column.className,
                    column.align === 'right' && 'text-right tabular-nums',
                  )}
                >
                  {column.refs && row[column.key] !== DASH ? (
                    <RefLinks refs={row[column.key].split(', ')} />
                  ) : (
                    row[column.key]
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
