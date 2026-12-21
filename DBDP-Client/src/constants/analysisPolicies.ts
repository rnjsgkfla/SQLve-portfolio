/**
 * 분석에 적용할 운영 정책과 판정 기준.
 * 백엔드에 정책 API가 생기기 전까지 와이어프레임 v5 값을 고정으로 둔다.
 */
export interface AnalysisPolicy {
  id: string
  name: string
  /** 슬로우 기준 실행시간(초). 이 시간 이상이면 개선 필요로 판정 */
  slowThresholdSec: number
  /** 허용 추정 오차(q-error, 배) */
  maxEstimateErrorRatio: number
  /** 측정 방식: 워밍업 횟수 + 측정 횟수 */
  warmupRuns: number
  measureRuns: number
}

export const ANALYSIS_POLICIES: readonly AnalysisPolicy[] = [
  {
    id: 'staging-default',
    name: '스테이징 DB 기본 정책',
    slowThresholdSec: 1,
    maxEstimateErrorRatio: 10,
    warmupRuns: 1,
    measureRuns: 3,
  },
]

export const DEFAULT_POLICY_ID = ANALYSIS_POLICIES[0].id
