import type { ResourcesResponse } from './types'

/** 실시간 차트 하나의 시계열 */
export interface LiveSeries {
  metric: string
  /** 조회 구간 (ms) */
  from: number
  to: number
  /** 점 간격 (ms) */
  step: number
  /** 시간 격자에 올린 점, 오래된 값부터. 수집이 안 된 칸은 null (0으로 채우지 않는다) */
  points: { at: number; value: number | null }[]
  /** 지금 값. 수집이 멈췄으면 null */
  latest: number | null
  /** 구간 최대. 값이 하나도 없으면 null */
  peak: { at: number; value: number } | null
  /**
   * 이 시각까지의 점은 백엔드가 2초 수집 전 구간을 1분 수집으로 채운 1분 평균이다(`minuteResolutionUntil`).
   * 모두 원래 간격이면 null
   */
  minuteUntil: number | null
}

/** 마지막 점이 이 배수 × 간격보다 오래됐으면 지금 값으로 보지 않는다 (monitoringAdapter와 같은 기준) */
const STALE_STEPS = 3

/**
 * 시계열 응답을 실시간 차트가 쓰는 모습으로 바꾼다.
 *
 * 점은 서버 격자에 맞춰 오지만 빠진 칸이 있을 수 있어, 첫 점을 기준으로 격자를 다시 만들고
 * 빈 칸을 null로 둔다. 그래야 선이 빈 구간을 건너 이어지지 않는다.
 *
 * 단 `minuteResolutionUntil` 앞은 1분 간격이 원래 간격이라 빈 칸을 넣지 않는다. 넣으면 1분 점이
 * 하나씩 떨어진 점이 되어 선으로 보이지 않는다. 마지막 1분 점과 첫 2초 점 사이도 이어 둔다.
 */
export function toLiveSeries(response: ResourcesResponse): LiveSeries[] {
  const from = Date.parse(response.from ?? '')
  const to = Date.parse(response.to ?? '')
  const step = (response.stepSeconds ?? 0) * 1000
  if (!Number.isFinite(from) || !Number.isFinite(to) || step <= 0) return []
  const parsedMinuteUntil = Date.parse(response.minuteResolutionUntil ?? '')
  const minuteUntil = Number.isFinite(parsedMinuteUntil) ? parsedMinuteUntil : null

  return (response.series ?? []).flatMap((series) => {
    if (!series.metric) return []
    const known = (series.points ?? [])
      .map((point) => ({ at: Date.parse(point.time ?? ''), value: point.value }))
      .filter(
        (point): point is { at: number; value: number } =>
          Number.isFinite(point.at) && typeof point.value === 'number',
      )
      .sort((a, b) => a.at - b.at)

    const points: LiveSeries['points'] = []
    for (const point of known) {
      const previous = points.at(-1)
      const minuteGap = minuteUntil !== null && point.at <= minuteUntil
      if (previous && !minuteGap) {
        const missing = Math.round((point.at - previous.at) / step) - 1
        for (let index = 1; index <= missing; index += 1) {
          points.push({ at: previous.at + index * step, value: null })
        }
      }
      points.push(point)
    }

    const last = known.at(-1)
    const peak = known.reduce<LiveSeries['peak']>(
      (best, point) => (best === null || point.value > best.value ? point : best),
      null,
    )
    const latest = last && to - last.at <= STALE_STEPS * step ? last.value : null
    return [{ metric: series.metric, from, to, step, points, latest, peak, minuteUntil }]
  })
}

/** 세로축 최대값. 위쪽 절반 눈금까지 깔끔하게 떨어지는 값으로 올린다 */
export function niceMax(value: number) {
  if (value <= 0) return 1
  const padded = value * 1.05
  const power = 10 ** Math.floor(Math.log10(padded))
  const step = [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((item) => item * power >= padded) ?? 10
  return step * power
}

export function formatClock(at: number, withSeconds = true) {
  return new Date(at).toLocaleTimeString('ko-KR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds && { second: '2-digit' }),
  })
}

/** 구간 안의 정각 분 눈금 */
export function minuteTicks(from: number, to: number) {
  const ticks: number[] = []
  // 양 끝 눈금은 라벨이 잘리므로 12초 안쪽만 쓴다
  for (let at = Math.ceil((from + 12_000) / 60_000) * 60_000; at <= to - 12_000; at += 60_000) {
    ticks.push(at)
  }
  return ticks
}
