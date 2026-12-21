import type { DashboardResource, ResourceSeries, ResourcesResponse } from './types'

/** 화면에 보여 줄 지표와 순서. 응답에 없는 지표는 건너뛴다 */
const METRICS: { metric: string; label: string; shortLabel: string }[] = [
  { metric: 'cpu', label: 'CPU 사용량', shortLabel: 'CPU' },
  { metric: 'memory', label: '메모리', shortLabel: '메모리' },
  { metric: 'connections', label: '커넥션', shortLabel: '커넥션' },
]

/** 스파크라인에 그릴 칸 수. 구간이 길면 한 칸이 여러 점을 품는다 */
const SPARKLINE_SLOTS = 28

/**
 * 마지막 점이 이 배수 × `stepSeconds`보다 오래됐으면 "지금 값"으로 보지 않는다.
 *
 * exporter가 멈춰도 응답은 200이고 옛 점이 그대로 온다. 그걸 그대로 보여 주면 10초마다
 * 갱신되는 현재 값처럼 보여서, 40분 전에 멈춘 값을 보고 지금 상태를 판단하게 된다.
 * 한두 칸 빠지는 건 흔하므로 여유를 두고 3배로 잡는다.
 */
const STALE_STEPS = 3

/**
 * `GET /api/monitoring/resources`를 자원 현황 패널·레일이 쓰는 모습으로 바꾼다.
 *
 * 응답은 원시 시계열(`cpu` cores, `memory` bytes, `connections` count)이고, 화면은 이미
 * 다듬어진 값(`value`, `unit`, `ratio`, `samples`)을 쓴다. 그 사이를 여기서 메운다.
 *
 * **`ratio`와 `samples`는 "구간 최대 대비"다.** CPU 코어 수나 `max_connections`처럼 100%를
 * 가리키는 기준값을 응답이 주지 않기 때문이다. 기준값을 지어내면 막대가 실제와 다른 의미가
 * 되므로, 받은 구간 안의 최대값을 기준으로 삼고 패널에 그 최대값을 함께 적는다.
 *
 * **수집이 안 된 구간은 0으로 채우지 않는다.** 응답은 점을 아예 빼서 보내므로(스펙),
 * `from`·`to`·`stepSeconds`로 시간 격자를 만들어 빈 칸을 `null`로 둔다. 0으로 채우면
 * "자원을 안 썼다"로 읽히지만 실제로는 "모른다"다.
 *
 * 디스크 읽기는 응답에 없어 목록에서 빠진다(와이어프레임의 네 번째 항목).
 */
export function toDashboardResources(response: ResourcesResponse): DashboardResource[] {
  const byMetric = new Map((response.series ?? []).map((series) => [series.metric, series]))
  return METRICS.flatMap(({ metric, label, shortLabel }) => {
    const series = byMetric.get(metric)
    if (!series) return []
    return [toResource(series, label, shortLabel, response)]
  })
}

function toResource(
  series: ResourceSeries,
  label: string,
  shortLabel: string,
  window: ResourcesResponse,
): DashboardResource {
  const points = series.points ?? []
  const values = points.map((point) => point.value ?? 0)
  const max = values.length > 0 ? Math.max(...values) : 0
  const format = formatterFor(series.metric)
  // 수집이 멈췄으면 마지막 값을 현재 값으로 쓰지 않는다
  const latest = isStale(points, window) ? undefined : values.at(-1)

  return {
    label,
    shortLabel,
    value: latest === undefined ? '-' : format(latest).value,
    unit: latest === undefined ? '' : format(latest).unit,
    // 기준값이 없어 구간 최대를 1로 본다. 최대가 0이면(쭉 0) 막대를 비운다
    ratio: latest === undefined || max === 0 ? 0 : latest / max,
    note: toNote(series, values, max, latest === undefined),
    samples: toSamples(series, window, max),
  }
}

/** 패널 아래 한 줄. 구간 최대를 적고, 수집이 멈췄으면 그 사실을 먼저 알린다 */
function toNote(series: ResourceSeries, values: number[], max: number, noCurrent: boolean): string {
  if (values.length === 0) return '수집된 값이 없습니다'
  const range = `구간 최대 ${formatWithUnit(series, max)}`
  // 값은 있는데 현재 값이 없다 = 마지막 점이 너무 오래됐다
  return noCurrent ? `수집 중단 / ${range}` : range
}

/**
 * 마지막 점이 조회 끝 시각(`to`)에서 너무 떨어졌는지.
 * 점이 없으면 "오래됐다"가 아니라 "값이 없다"라서 false다(값 쪽에서 이미 `-`가 된다).
 */
function isStale(points: NonNullable<ResourceSeries['points']>, window: ResourcesResponse) {
  const lastAt = Date.parse(points.at(-1)?.time ?? '')
  const to = Date.parse(window.to ?? '')
  const stepSeconds = window.stepSeconds ?? 0
  if (!Number.isFinite(lastAt) || !Number.isFinite(to) || stepSeconds <= 0) return false
  return to - lastAt > STALE_STEPS * stepSeconds * 1000
}

/**
 * 점을 시간 격자에 올려 스파크라인 칸으로 만든다. 값이 없는 칸은 `null`이다.
 *
 * 한 칸에 점이 여러 개 들어오면(구간이 길거나 step이 촘촘하면) 최대값을 쓴다. 평균을 쓰면
 * 짧게 튄 구간이 묻혀, 자원 그래프를 보는 목적(튄 지점 찾기)에 맞지 않는다.
 */
function toSamples(
  series: ResourceSeries,
  window: ResourcesResponse,
  max: number,
): (number | null)[] {
  const from = Date.parse(window.from ?? '')
  const to = Date.parse(window.to ?? '')
  const slots: (number | null)[] = Array.from({ length: SPARKLINE_SLOTS }, () => null)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return slots

  const slotMs = (to - from) / SPARKLINE_SLOTS
  for (const point of series.points ?? []) {
    const at = Date.parse(point.time ?? '')
    if (!Number.isFinite(at)) continue
    const index = Math.min(Math.floor((at - from) / slotMs), SPARKLINE_SLOTS - 1)
    if (index < 0) continue
    const ratio = max === 0 ? 0 : (point.value ?? 0) / max
    const current = slots[index]
    slots[index] = current === null ? ratio : Math.max(current, ratio)
  }
  return slots
}

/** 지표 단위에 맞춰 값과 단위를 나눈다. 화면이 값과 단위를 다른 크기로 보여 준다 */
function formatterFor(metric: string | undefined) {
  if (metric === 'memory') return formatBytes
  if (metric === 'connections')
    return (value: number) => ({ value: String(Math.round(value)), unit: '개' })
  // cpu(cores). 0.004 cores처럼 작은 값이 많아 소수 둘째 자리까지 본다
  return (value: number) => ({ value: value.toFixed(2), unit: 'cores' })
}

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return { value: (bytes / 1024 ** 3).toFixed(1), unit: 'GB' }
  return { value: Math.round(bytes / 1024 ** 2).toString(), unit: 'MB' }
}

function formatWithUnit(series: ResourceSeries, value: number) {
  const formatted = formatterFor(series.metric)(value)
  return `${formatted.value} ${formatted.unit}`
}
