import type { DashboardChart } from '@/api/types'

/** 가로축 위에 올린 점 하나. 수집이 안 된 칸은 `value`가 null이다 */
export interface WindowPoint {
  at: number
  value: number | null
}

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/**
 * 24시간 추이(`/dashboard`의 `traffic`)에서 **산점도와 같은 1시간 구간**만 잘라 낸다.
 *
 * 산점도(`/metrics/response-points`)와 트래픽은 API가 다르지만 같은 1분 격자 위에 있다
 * (스펙: "at은 /dashboard 1분 값과 같은 분 끝 시각이라 트래픽과 x축을 공유한다").
 * 그래서 두 차트가 가로축 하나를 나눠 쓸 수 있고, 응답시간이 튄 시각에 트래픽이 어땠는지
 * 눈으로 바로 잇는다.
 *
 * 추이에는 시각이 없고 값만 줄로 온다. 간격이 일정하다는 것만 알 수 있어, 점 개수로 간격을
 * 되짚어 시각을 붙인다. 점 개수로 나누므로 1분 값(1440개)이든 더 성긴 목 데이터든 같다.
 *
 * **마지막 점은 `measuredAt`이 아니라 그 직전 분 경계에 놓는다.** `measuredAt`은 응답을 만든
 * 시각(초까지 있음)이고, 추이는 **현재 분을 뺀 완료된 분**만 주기 때문이다. 초를 그대로 두면
 * 모든 점이 그만큼 밀리고, 마지막 점은 산점도의 `to`(분 단위로 절삭)보다 뒤라 아래 필터에서
 * 잘려 나간다. `10:00:45`에 받은 응답의 마지막 값은 `09:59`분의 값이고 그 분이 끝나는
 * 시각이 `10:00:00`이라, 분 경계로 내리면 산점도와 정확히 포개진다 (리뷰 #103).
 */
export function sliceTrafficWindow(
  chart: DashboardChart,
  measuredAt: string,
  seriesId: string,
  from: number,
  to: number,
): WindowPoint[] {
  const series = chart.series.find((item) => item.id === seriesId)
  const measured = Date.parse(measuredAt)
  if (!series || series.points.length === 0 || !Number.isFinite(measured)) return []

  const last = Math.floor(measured / MINUTE_MS) * MINUTE_MS
  // 추이는 늘 24시간이다(스펙). 점 개수로 한 점이 품는 시간을 되짚는다
  const total = series.points.length
  const stepMs = DAY_MS / total
  return series.points
    .map((value, index) => ({ at: last - (total - 1 - index) * stepMs, value }))
    .filter((point) => point.at >= from && point.at <= to)
}
