import { WARNING_ISSUE_PERCENT } from '@/api/analysisAdapter'
import type { AnalysisCandidate, PlanNode, PlanSqlLink } from '@/api/types'
import { formatDuration, formatPercent } from '@/components/analysis/analysisFormat'
import { cn } from '@/lib/utils'

/** 병목 태그와 비중 글자 색 (와이어프레임 v7) */
const BOTTLENECK_TEXT = 'text-[#e42939]'
/** 회색 태그 (`예상 계획`, `병목 아님`) */
const NEUTRAL_TAG = 'bg-result-chip text-result-sub'
/** 측정값, 후보 적용 시, SQL 위치 소제목 */
const SECTION_TITLE = 'pb-1 text-xs leading-4 font-bold text-result-sub'
/** 후보 적용 전후 차이가 이 비율(%) 안쪽이면 측정 오차와 구분하기 어려워 `거의 없음`으로 둔다 */
const NEGLIGIBLE_CHANGE_PERCENT = 5

/** SQL 위치 버튼 글: `7–9행 필터`, `6행 FROM`, `15–18행 조인` */
function linkRangeLabel(link: PlanSqlLink) {
  const range =
    link.startLine === link.endLine ? `${link.startLine}` : `${link.startLine}–${link.endLine}`
  return `${range}행 ${link.label}`
}

/** 이름 오른쪽 상태 태그와 그 아래 설명 문장 */
function nodeStatus(node: PlanNode, estimated: boolean) {
  const percent = formatPercent(node.timePercent)
  if (estimated) {
    return {
      tag: '예상 계획',
      tagClass: NEUTRAL_TAG,
      lines: [`실측이 없어 예상 비용의 ${percent}로 봤어요.`],
    }
  }
  if (node.issue === 'TIME') {
    return { tag: '병목', tagClass: cn('bg-[#fff0f1]', BOTTLENECK_TEXT), lines: [] }
  }
  if (node.issue === 'WARNING') {
    return {
      tag: '주의',
      tagClass: 'bg-result-warn-bg text-result-warn-text',
      lines: [
        `전체 실행시간의 ${percent}예요.`,
        `주의 기준(${WARNING_ISSUE_PERCENT}%) 이상이라 표시했어요.`,
      ],
    }
  }
  return {
    tag: '병목 아님',
    tagClass: NEUTRAL_TAG,
    lines: [
      `전체 실행시간의 ${percent}예요.`,
      `주의 기준(${WARNING_ISSUE_PERCENT}%)보다 낮아 튜닝 대상이 아니에요.`,
    ],
  }
}

/**
 * 후보를 적용했을 때 이 노드의 실행시간 변화 (와이어프레임 v7 `후보 A 적용 시`).
 * 후보 실측 계획에서 대상 테이블과 별칭이 같은 노드가 하나뿐일 때만 비교한다. 못 찾으면 null
 */
function candidateEffect(node: PlanNode, candidate: AnalysisCandidate | null, measured: boolean) {
  if (!candidate?.plan || !measured || !node.target) return null
  const matches = candidate.plan.filter((item) => item.target === node.target)
  if (matches.length !== 1 || matches[0].actualRows === null) return null
  const after = matches[0].selfTimeMs
  const before = node.selfTimeMs
  const time = `${formatDuration(before)} → ${formatDuration(after)}`
  if (before <= 0) return { time, change: '—', improved: false }
  const percent = (1 - after / before) * 100
  if (Math.abs(percent) < NEGLIGIBLE_CHANGE_PERCENT)
    return { time, change: '거의 없음', improved: false }
  return percent > 0
    ? { time, change: `${percent.toFixed(1)}% 감소`, improved: true }
    : { time, change: `${(-percent).toFixed(1)}% 증가`, improved: false }
}

function Row({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-[#eef0f3] py-2 text-[13px] leading-5">
      <dt className="text-result-label">{label}</dt>
      <dd className={cn('text-right font-medium text-result-ink', valueClass)}>{value}</dd>
    </div>
  )
}

/**
 * 선택한 노드 (와이어프레임 v7 `Node detail card`).
 * 제목은 대상 테이블과 상태 태그(병목 / 주의 / 병목 아님), 그 아래 측정값과 SQL 위치를 둔다.
 * SQL 위치를 누르면 옆 SQL 비교에서 그 줄로 옮겨 간다.
 *
 * 후보 적용 시 값은 후보 실측 계획에서 같은 테이블의 노드를 찾아 비교한다. 못 찾으면 `측정값 없음`이다.
 */
export function NodeDetailPanel({
  node,
  estimated = false,
  candidate = null,
  onSelectLink,
}: {
  node: PlanNode
  /** 예상 계획(실측 없음)이면 true */
  estimated?: boolean
  candidate?: AnalysisCandidate | null
  /** SQL 위치 버튼을 눌렀을 때 */
  onSelectLink?: (link: PlanSqlLink) => void
}) {
  const status = nodeStatus(node, estimated)
  const measured = !estimated && node.actualRows !== null
  const effect = candidateEffect(node, candidate, measured)

  return (
    <section
      aria-label="선택한 노드"
      className="flex flex-col gap-6 rounded-md border border-result-line bg-white p-6"
    >
      <div className="flex flex-col gap-1.5">
        <p className="text-xs leading-4 font-semibold text-result-muted">선택한 노드</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[17px] leading-6 font-bold break-all text-result-ink">
            {node.target ?? node.type}
          </p>
          <span
            className={cn(
              'rounded-xs px-1.5 py-[3px] text-xs leading-4 font-semibold',
              status.tagClass,
            )}
          >
            {status.tag}
          </span>
        </div>
        {status.lines.length > 0 && (
          <p className="text-[13px] leading-5 text-result-sub">
            {status.lines.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <h3 className={SECTION_TITLE}>측정값</h3>
        <dl>
          <Row label="노드" value={node.type} />
          <Row label="실행시간" value={measured ? formatDuration(node.selfTimeMs) : '실측 없음'} />
          <Row
            label={estimated ? '예상 비용 대비' : '전체 대비'}
            value={formatPercent(node.timePercent)}
            valueClass={cn(
              'font-bold',
              node.issue === 'TIME' && BOTTLENECK_TEXT,
              node.issue === 'WARNING' && 'text-result-warn-text',
            )}
          />
          <Row label="반복 조회" value={`${node.loops.toLocaleString('ko-KR')}회`} />
          <Row
            label="조회당 제외된 행"
            value={
              node.rowsRemovedPerLoop === null
                ? measured
                  ? '0행'
                  : '실측 없음'
                : `평균 ${node.rowsRemovedPerLoop.toLocaleString('ko-KR')}행`
            }
          />
        </dl>
      </div>

      {candidate && (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2 pb-1">
            <h3 className="shrink-0 text-xs font-bold text-result-sub">
              후보 {candidate.id} 적용 시
            </h3>
            <span
              title={candidate.name}
              className="truncate rounded-xs bg-result-chip px-1.5 py-0.5 text-[11px] text-result-sub"
            >
              {candidate.name}
            </span>
          </div>
          <dl>
            <Row label="실행시간" value={effect?.time ?? '측정값 없음'} />
            <Row
              label="변화"
              value={effect?.change ?? '—'}
              valueClass={cn(
                'font-bold',
                effect?.improved ? 'text-[#26506f]' : effect && 'text-result-sub',
              )}
            />
          </dl>
        </div>
      )}

      {node.sqlLinks.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className={SECTION_TITLE}>SQL 위치</h3>
          <div className="flex flex-wrap gap-2 pt-1">
            {node.sqlLinks.map((link) => (
              <button
                key={`${link.label}-${link.startLine}`}
                type="button"
                onClick={() => onSelectLink?.(link)}
                className="rounded-sm border border-[#d1d6db] bg-white px-2.5 py-1 text-xs leading-[18px] font-medium text-result-body hover:bg-result-tint"
              >
                {linkRangeLabel(link)}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
