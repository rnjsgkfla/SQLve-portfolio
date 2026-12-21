import { EmptyNotice } from './emptyNotice'

/**
 * 개선 후보를 만들지 않았을 때(판정 정상) 안내. `분석 결과` 카드 안 아래쪽에 둔다.
 * 판정은 AI가 하므로 실행시간이 기준을 넘었는데 정상일 수 있다. 그때는 기준 안이라고 쓰지 않는다.
 */
export function NoCandidates({
  slowThresholdSec,
  withinThreshold = true,
}: {
  slowThresholdSec: number
  /** 실행시간이 판정 기준 안인지. 실측하지 못했거나 기준을 넘었으면 false */
  withinThreshold?: boolean
}) {
  return (
    <EmptyNotice role="region" aria-label="개선 후보 없음" title="개선 후보를 만들지 않았어요">
      {withinThreshold
        ? `실행시간이 판정 기준(${slowThresholdSec} s) 안이라 인덱스나 SQL 변경을 시험하지 않았어요.`
        : 'AI 판정이 정상이라 인덱스나 SQL 변경을 시험하지 않았어요.'}
      <br />
      실행계획과 원문 SQL은 보고서에서 볼 수 있어요.
    </EmptyNotice>
  )
}
