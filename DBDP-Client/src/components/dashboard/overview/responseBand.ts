import type { ResponsePoint } from '@/api/types'

const MINUTE_MS = 60_000

/** 1분 칸 하나의 분위수. 칸의 시각은 점의 `at`(그 1분의 끝)과 같다 */
export interface BandSlot {
  at: number
  p50: number
  p95: number
}

/**
 * 응답시간 점을 1분 칸마다 묶어 중앙값(p50)과 p95를 낸다. 오래된 칸부터.
 *
 * 분위수 띠 시안(#187)에서 "정상 범위"를 그리는 데 쓴다. 띠가 통째로 오르면 전체가 느려진 것이고,
 * 띠는 그대로인데 점만 튀면 일부 쿼리 문제다. 점 하나는 한 쿼리의 1분 평균이라 쿼리마다 한 표씩이다
 * (호출 수로 가중하지 않는다. 자주 도는 쿼리 하나가 띠를 독차지하지 않게).
 *
 * 분위수는 가장 가까운 순위(nearest-rank)로 고른다.
 *
 * **각 칸은 앞뒤 `reach`분을 함께 본 이동 구간이다**(기본 2 → 5분). 1분에 점이 몇 개뿐이라
 * 칸 하나로만 내면 p95가 그 몇 개 중 최댓값이 되어 띠가 톱니처럼 튄다.
 */
export function toBand(dots: ResponsePoint[], reach = 2): BandSlot[] {
  const byMinute = new Map<number, number[]>()
  for (const dot of dots) {
    const at = Date.parse(dot.at)
    if (!Number.isFinite(at) || !Number.isFinite(dot.ms)) continue
    const list = byMinute.get(at)
    if (list) list.push(dot.ms)
    else byMinute.set(at, [dot.ms])
  }
  const minutes = [...byMinute.keys()].sort((a, b) => a - b)
  return minutes.map((at) => {
    const values = minutes
      .filter((other) => Math.abs(other - at) <= reach * MINUTE_MS)
      .flatMap((other) => byMinute.get(other) ?? [])
    const sorted = values.toSorted((a, b) => a - b)
    return { at, p50: rank(sorted, 0.5), p95: rank(sorted, 0.95) }
  })
}

function rank(sorted: number[], q: number) {
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)]
}
