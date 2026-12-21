import { UNMEASURED_LABEL } from '@/api/analysisAdapter'
import type { AnalysisDecision, AnalysisResult } from '@/api/types'
import { formatBytes, formatExecTime } from '@/components/analysis/analysisFormat'
import { cn } from '@/lib/utils'

import { RESULT_CARD } from './resultStyles'

const BAD_BADGE = 'bg-[#ffeded] text-[#cc2b2b]'

/**
 * `개선 필요`의 세부 판정별 배지 (#174).
 * `OPS_ACTION`을 `개선 필요`로 두면 아래 개선 후보 영역의 `SQL 수정 대상이 아닙니다`와 어긋나 보인다.
 * `NEEDS_REVIEW`는 문제가 확인된 게 아니라 근거가 부족한 것이라, 위험 색 대신 실행계획 트리의
 * 주의 노드와 같은 주황(`result-warn`)으로 둔다. 세부 판정이 없으면 `FIX`로 본다(`rewriteAttempted`와 같은 기준).
 */
const DECISION_BADGE: Record<AnalysisDecision, { label: string; className: string }> = {
  FIX: { label: '개선 필요', className: BAD_BADGE },
  OPS_ACTION: { label: '운영 조치 필요', className: BAD_BADGE },
  NEEDS_REVIEW: { label: '검토 필요', className: 'bg-result-warn-bg text-result-warn-text' },
}

const OK_BADGE = { label: '정상', className: 'bg-result-good-bg text-result-good' }

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium whitespace-nowrap text-ink-secondary">{label}</span>
      <span className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="font-mono text-lg leading-7 font-medium text-result-ink">{value}</span>
        {sub && <span className="text-xs text-ink-tertiary">{sub}</span>}
      </span>
    </div>
  )
}

/**
 * 분석 결과 상단 쿼리 요약 (와이어프레임 v7 `Query Bar`).
 * 왼쪽: 보고서 제목(서버 `title`, 없으면 SQL 입력 화면에서 넣은 이름)과 판정 배지(세부 판정별 문구)
 * 오른쪽: 실행시간(판정 기준과 함께), DB 디스크 읽기(용량과 블록 수)
 *
 * 실측을 건너뛴 분석(시간 초과, 운영 DB)은 두 지표가 없어 `측정 안 됨`으로 두고 이유를 아래 줄에 적는다.
 * 0으로 그리면 너무 느려 측정하지 못한 쿼리가 가장 빠른 쿼리처럼 보인다.
 */
export function QuerySummaryBar({ result }: { result: AnalysisResult }) {
  const { baseline, verdict, decision, unmeasuredReason } = result
  const badge = verdict === 'NEEDS_IMPROVEMENT' ? DECISION_BADGE[decision ?? 'FIX'] : OK_BADGE

  return (
    <section
      aria-label="쿼리 요약"
      className={cn(
        RESULT_CARD,
        'flex min-h-22 flex-wrap items-center justify-between gap-x-10 gap-y-3 px-6 py-4',
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-5">
          <h1 className="min-w-0 text-2xl leading-[34px] font-bold break-all text-ink">
            {result.title || result.queryName || '이름 없는 쿼리'}
          </h1>
          <span
            className={cn(
              'shrink-0 rounded-xs px-1.5 py-[3px] text-[13px] font-medium',
              badge.className,
            )}
          >
            {badge.label}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-10">
        <Stat
          label={`실행시간 (기준 ${result.slowThresholdSec} s)`}
          value={unmeasuredReason ? UNMEASURED_LABEL : formatExecTime(baseline.execMs)}
        />
        <Stat
          label="DB 디스크 읽기"
          value={unmeasuredReason ? UNMEASURED_LABEL : formatBytes(baseline.diskReadBytes)}
          sub={
            unmeasuredReason ? undefined : `${baseline.diskReadBlocks.toLocaleString('ko-KR')} 블록`
          }
        />
      </div>

      {unmeasuredReason && <p className="w-full text-sm text-result-label">{unmeasuredReason}</p>}
    </section>
  )
}
