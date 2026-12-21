import { TIME_BAR_COLOR } from './reportChart'
import type { ReportDetail } from '@/api/report'
import { CARD } from '@/components/common/cardStyles'
import { cn } from '@/lib/utils'

import {
  type Caution,
  cautions,
  diagnosisAgent,
  diagnosisLead,
  timeComparison,
  verificationFacts,
  verificationOpen,
} from './reportFacts'
import {
  DASH,
  entryLabel,
  formatDateTime,
  formatMs,
  personLabel,
  reduction,
  targetLabel,
} from './reportFormat'
import { FactStrip, Tally, ToneIcon, Verdict } from './reportParts'
import { ReportProgress } from './reportProgress'

/**
 * 대시보드 DB 요약과 같은 패널: 위쪽 제목과 상태 바, 아래쪽 라벨과 값으로 나눈 요청 정보.
 */
export function ReportTitle({ detail }: { detail: ReportDetail }) {
  const { meta, report } = detail
  const facts = [
    { label: '요청자', value: personLabel(meta.requester) },
    {
      label: meta.requestedAt ? '요청 시각' : '생성 시각',
      value: formatDateTime(meta.requestedAt ?? meta.createdAt),
    },
    { label: '대상 DB', value: targetLabel(meta) },
    { label: '점검 유형', value: entryLabel(report) },
    { label: '진단 에이전트', value: diagnosisAgent(detail) },
  ]
  return (
    <div className="rounded-lg border border-result-line bg-result-tint px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4 border-b border-result-line pb-4">
        <h1 className="min-w-0 text-[22px] leading-8 font-bold break-words text-result-ink">
          {meta.title}
        </h1>
        <ReportProgress detail={detail} className="w-full max-w-[400px]" />
      </div>
      <dl className="grid grid-cols-1 gap-y-4 pt-4 sm:grid-cols-2 xl:grid-cols-5">
        {facts.map(({ label, value }) => (
          <div
            key={label}
            className="min-w-0 sm:pr-6 xl:border-l xl:border-result-line xl:px-5 xl:first:border-l-0 xl:first:pl-0 xl:last:pr-0"
          >
            <dt className="text-xs leading-5 text-result-label">{label}</dt>
            <dd className="mt-1.5 text-[13px] leading-5 font-semibold break-words text-result-body">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** 실행시간 막대. 가장 긴 값을 100%로 두고 비율대로 그린다. 옅은 바탕 줄 위에 끝이 둥근 막대다 */
function TimeBars({ detail }: { detail: ReportDetail }) {
  const { note, bars, missing, remarks } = timeComparison(detail, reduction)
  const max = Math.max(...bars.map((bar) => bar.ms), 1)
  return (
    <section aria-label="실행시간">
      <h2 className={SUMMARY_LABEL}>
        실행시간
        <span className="font-normal text-result-label">{note}</span>
      </h2>
      {missing && (
        <p className="mt-3 text-[13px] text-result-label">
          <span className="mr-2 text-[15px] font-semibold">{DASH}</span>
          {missing}
        </p>
      )}
      <dl className="mt-3 flex flex-col gap-3">
        {bars.map((bar) => (
          <div key={bar.label} className="flex items-center">
            <dt className="w-14 shrink-0 text-[13px] text-result-label">{bar.label}</dt>
            <dd className="flex min-w-0 flex-1 items-center gap-3">
              <span
                className="block h-3.5 w-[170px] shrink-0 rounded-full bg-result-subtle"
                aria-hidden
              >
                <span
                  className={cn('block h-full min-w-3.5 rounded-full', TIME_BAR_COLOR[bar.kind])}
                  style={{ width: `${(bar.ms / max) * 100}%` }}
                />
              </span>
              <span className="flex shrink-0 items-baseline gap-2.5">
                <span className="font-mono text-lg leading-6 font-semibold text-result-ink tabular-nums">
                  {formatMs(bar.ms)}
                </span>
                {bar.tags?.map((tag) => (
                  <Verdict key={tag.text} tone={tag.tone}>
                    {tag.text}
                  </Verdict>
                ))}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {remarks.length > 0 && (
        <p className="mt-3 text-xs leading-5 text-result-label">{remarks.join('. ')}</p>
      )}
    </section>
  )
}

/** 요약 카드의 작은 칸 이름 (`실행시간`) */
const SUMMARY_LABEL = 'flex items-baseline gap-2 text-xs font-medium text-result-label'

/**
 * 병목 진단: 분석 결과 화면의 `병목 진단` 카드와 같은 모양이다. 카드 제목 아래 옅은 회색 상자에 병목 한 문장을
 * 둔다. 보고서에서 가장 먼저 읽을 문장이라 상자 안 글자는 다른 칸보다 크게 둔다. 카드 두 칸을 가로질러 쓴다.
 */
function Headline({ detail }: { detail: ReportDetail }) {
  const { headline, missing } = diagnosisLead(detail)
  return (
    <section aria-label="병목 진단" className="flex min-w-0 flex-col gap-3 lg:col-span-2">
      <h2 className="text-base font-bold text-result-ink">병목 진단</h2>
      <div className="rounded-md bg-result-subtle px-5 py-4">
        {/* 문장은 보고서 제목(굵게)과 구분되게 중간 굵기로 둔다 */}
        <p
          className={cn(
            'max-w-[920px] text-lg leading-7 font-medium tracking-[-0.01em]',
            headline ? 'text-result-ink' : 'text-result-label',
          )}
        >
          {headline ?? DASH}
          {missing && <span className="ml-2 text-[13px] font-normal">{missing}</span>}
        </p>
      </div>
    </section>
  )
}

/**
 * 판정(다음 경로)과 그렇게 정한 이유. 오른쪽 실행시간과 같은 줄에서 시작한다(#217).
 * 진단한 에이전트는 결정에 쓰이지 않아 제목 아래 요청 정보 줄에 둔다.
 */
function Route({ detail }: { detail: ReportDetail }) {
  const { route, reasons } = diagnosisLead(detail)
  return (
    <section aria-label="판정" className="min-w-0">
      <h2 className={SUMMARY_LABEL}>판정</h2>
      <p
        className={cn(
          'mt-2 text-[17px] leading-6 font-semibold',
          route ? 'text-result-ink' : 'text-result-label',
        )}
      >
        {route ?? DASH}
      </p>
      {reasons.map((text) => (
        <p key={text} className="mt-1 max-w-[820px] text-[13px] leading-5 text-result-label">
          {text}
        </p>
      ))}
    </section>
  )
}

/**
 * 검증 결과 (후보 있음). "믿고 승인해도 되나"의 답이라 요약 카드 안에 둬서 첫 화면에서 보이게 한다.
 * 판정을 크게, 무엇으로 확인했는지를 그 아래에 적는다.
 */
function Verification({ detail }: { detail: ReportDetail }) {
  if (!detail.report.rewrite.candidate) return null
  const facts = verificationFacts(detail)
  return (
    <section id="verification" aria-label="검증 결과" className="scroll-mt-20 lg:col-span-2">
      <h2 className={cn(SUMMARY_LABEL, 'mb-2')}>
        검증 결과
        <Tally items={facts.flatMap((fact) => (fact.verdict ? [fact.verdict] : []))} />
      </h2>
      <FactStrip facts={facts} />
    </section>
  )
}

/**
 * 결정 전에 다시 볼 것 한 줄. 아래 구역에 흩어진 "확인 필요", "미확인", "참고"를 맨 위에 모으고,
 * 누르면 그 구역으로 내려간다. 하나도 없으면 "없음"이라고 적는다 (줄을 숨기면 안 본 것과 구분되지 않는다).
 * 항목은 대시보드 제목 옆 칩과 같은 작은 칩이다. 문제(빨강)만 빨간 바탕을 쓰고 나머지는 회색 칩이다.
 */
function Cautions({ detail }: { detail: ReportDetail }) {
  // 검증 항목은 바로 위 검증 결과 칸에 있어 하나씩 다시 적지 않는다. 다만 실패하거나 확인하지 못한
  // 항목이 있으면 한 줄로 남긴다. 다 빼면 검증만 걸린 보고서가 "없음"으로 읽힌다
  const open = verificationOpen(detail)
  const verification: Caution[] =
    open.failed > 0
      ? [
          {
            text: `검증 결과 확인 필요 ${open.failed + open.unknown}건`,
            anchor: 'verification',
            tone: 'bad',
          },
        ]
      : open.unknown > 0
        ? [{ text: `검증 미확인 ${open.unknown}건`, anchor: 'verification', tone: 'plain' }]
        : []
  const items = [
    ...verification,
    ...cautions(detail).filter((item) => item.anchor !== 'verification'),
  ].sort((a, b) => Number(a.tone === 'plain') - Number(b.tone === 'plain'))
  const label = detail.report.rewrite.candidate ? '승인 전 확인' : '결정 전 확인'
  return (
    <section
      aria-label={label}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] lg:col-span-2"
    >
      <h2 className="shrink-0 text-xs font-medium text-result-label">{label}</h2>
      {items.length === 0 ? (
        <p className="text-result-label">없음</p>
      ) : (
        <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {items.map((item) => {
            const chip = cn(
              'flex items-center gap-1 rounded-xs px-2 py-1 text-xs leading-4',
              item.tone === 'bad'
                ? 'bg-result-bad-bg font-semibold text-result-bad-text'
                : 'bg-result-chip font-medium text-result-sub',
            )
            const body = (
              <>
                {item.tone === 'bad' && <ToneIcon tone="bad" className="size-3" />}
                {item.text}
              </>
            )
            return (
              <li key={item.text}>
                {item.anchor ? (
                  <a
                    href={`#${item.anchor}`}
                    className={cn(chip, 'transition-[filter] hover:brightness-95')}
                  >
                    {body}
                  </a>
                ) : (
                  <span className={chip}>{body}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/**
 * 요약 카드: 맨 위에 병목 진단 문장을 카드 폭으로 두고, 그 아래 왼쪽 판정과 오른쪽 실행시간 막대를
 * 같은 높이에서 시작한다. 후보가 있으면 그 아래에 검증 결과 네 칸을 둔다. 좁으면 위아래로 쌓는다. 막대는 170px로 고정이라 넓어져도 늘어나지 않는다.
 */
export function ReportSummary({ detail }: { detail: ReportDetail }) {
  return (
    <div
      className={cn(
        CARD,
        'grid items-start gap-x-16 gap-y-6 px-7 py-6 lg:grid-cols-[minmax(0,1fr)_440px]',
      )}
    >
      <Headline detail={detail} />
      <Route detail={detail} />
      <TimeBars detail={detail} />
      <Verification detail={detail} />
      <Cautions detail={detail} />
    </div>
  )
}
