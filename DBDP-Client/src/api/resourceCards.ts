import type { ResourceSeries, ResourcesResponse } from './types'

/**
 * [대시보드] 탭 왼쪽 아래 자원 카드 한 장.
 *
 * `toResourceCards`가 `GET /api/monitoring/resources`의 원시 시계열에서 만든다.
 * ERD 탭의 자원 레일·패널은 같은 응답을 다른 모습(`toDashboardResources`)으로 쓴다. 카드는
 * **한도 대비 %**를 큰 숫자로 보여 주고 레일은 구간 최대 대비 막대를 보여 줘서, 값·단위·설명을
 * 만드는 규칙이 아예 다르다. 한 함수로 묶으면 양쪽 분기만 늘어나 따로 둔다.
 */
export interface ResourceCard {
  metric: ResourceCardMetric
  /** 카드 제목 (예: DB 커넥션) */
  label: string
  /** 큰 숫자. 값이 없으면 `-` */
  value: string
  /** 숫자 옆 단위 (예: %, MB/s, / 200) */
  unit: string
  /** 카드 오른쪽 위 한 줄. 주의 기준(한도 대비 %), 기준이 없으면 구간 최대 */
  note: string
  /** 지금 값이 주의 기준을 넘었는지. 선 색이 바뀐다 */
  raised: boolean
  /**
   * 스파크라인 점 (0~1), 오래된 값부터. 구간 최대를 1로 본다.
   * **수집이 안 된 칸은 `null`이다.** 0으로 채우면 "자원을 안 썼다"로 읽힌다.
   */
  samples: (ResourceSample | null)[]
}

export interface ResourceSample {
  at: number
  ratio: number
  displayValue: string
}

export type ResourceCardMetric = 'cpu' | 'memory' | 'disk_read' | 'connections'

/** 카드로 보여 줄 지표와 순서 */
const CARDS: { metric: ResourceCardMetric; label: string }[] = [
  { metric: 'cpu', label: 'CPU' },
  { metric: 'memory', label: '메모리' },
  { metric: 'disk_read', label: '디스크 읽기' },
  { metric: 'connections', label: 'DB 커넥션' },
]

/** 스파크라인 칸 수. 1시간을 30초 간격으로 받으면 120점이라 두 점이 한 칸에 들어간다 */
const SPARKLINE_SLOTS = 60

/** 마지막 점이 이 배수 × `stepSeconds`보다 오래됐으면 지금 값으로 보지 않는다 (monitoringAdapter와 같은 기준) */
const STALE_STEPS = 3

const NOT_COLLECTED = '수집하지 않는 지표입니다'

/**
 * 자원 시계열을 자원 카드 네 장으로 바꾼다.
 *
 * **큰 숫자는 한도(`capacity`) 대비 %다.** CPU 한도(코어)·메모리 한도·`max_connections`를
 * 백엔드가 함께 주므로, 와이어프레임의 `58 %`를 지어내지 않고 그대로 만들 수 있다.
 * 한도를 모르는 지표(디스크 읽기)만 원래 단위(MB/s)로 보여 준다.
 *
 * 응답에 없는 지표도 카드 자리는 남긴다. 칸이 비면 고장으로 보이므로 값 대신 이유를 적는다.
 */
export function toResourceCards(response: ResourcesResponse): ResourceCard[] {
  const byMetric = new Map((response.series ?? []).map((series) => [series.metric, series]))
  return CARDS.map(({ metric, label }) => {
    const series = byMetric.get(metric)
    if (!series) {
      return {
        metric,
        label,
        value: '-',
        unit: '',
        note: NOT_COLLECTED,
        raised: false,
        samples: [],
      }
    }
    return toCard(metric, label, series, response)
  })
}

function toCard(
  metric: ResourceCardMetric,
  label: string,
  series: ResourceSeries,
  window: ResourcesResponse,
): ResourceCard {
  const points = series.points ?? []
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => typeof value === 'number')
  const peak = values.length > 0 ? Math.max(...values) : null
  // 수집이 멈췄으면 마지막 값을 지금 값으로 쓰지 않는다
  const latest = isStale(points, window) ? null : (values.at(-1) ?? null)
  const scale = scaleFor(metric, series)

  return {
    metric,
    label,
    value: latest === null ? '-' : scale.format(scale.measure(latest)),
    unit: latest === null ? '' : scale.unit,
    note: toNote(scale, peak, latest === null && values.length > 0, warningPercent(series)),
    raised: latest !== null && scale.warning !== null && scale.measure(latest) > scale.warning,
    samples: toSamples(series, window, peak, scale),
  }
}

/** 원시 값을 화면에 쓰는 단위로 옮기는 규칙 */
interface Scale {
  /** 원시 값 → 화면 단위 값 (예: 코어 수 → %) */
  measure: (value: number) => number
  /** 화면 단위 값 → 글자 (예: 58) */
  format: (measured: number) => string
  /** 큰 숫자 옆 단위 (예: %, MB/s, / 200) */
  unit: string
  /** 주의 기준 (화면 단위). 한도를 모르면 null */
  warning: number | null
}

function scaleFor(metric: ResourceCardMetric, series: ResourceSeries): Scale {
  const capacity = series.capacity ?? null
  const warning = series.warning ?? null
  const round = (value: number) => Math.round(value)
  const asText = (measured: number) => String(measured)

  // 커넥션은 `84 / 200`처럼 한도를 그대로 보여 준다. %로 바꾸면 남은 자리 수를 못 읽는다
  if (metric === 'connections') {
    return {
      measure: round,
      format: asText,
      unit: capacity === null ? '개' : `/ ${round(capacity)}`,
      warning: warning === null ? null : round(warning),
    }
  }

  // 디스크 읽기는 한도가 없어 원래 단위로 둔다. 응답 단위가 bytes 계열(백엔드는 `bytes/s`)이면
  // MB/s로 줄인다. 10 MB/s 아래는 소수 한 자리까지 보여 줘야 0과 1만 오가지 않는다
  if (metric === 'disk_read') {
    const bytes = series.unit?.startsWith('bytes') ?? false
    const toMb = (value: number) => (bytes ? value / 1024 ** 2 : value)
    return {
      measure: toMb,
      format: (measured) => (measured < 10 ? measured.toFixed(1) : String(round(measured))),
      unit: 'MB/s',
      warning: warning === null ? null : toMb(warning),
    }
  }

  // CPU(코어)와 메모리(bytes)는 단위가 눈에 안 들어와 한도 대비 %로 바꾼다
  if (capacity !== null && capacity > 0) {
    return {
      measure: (value) => round((value / capacity) * 100),
      format: asText,
      unit: '%',
      warning: warning === null ? null : round((warning / capacity) * 100),
    }
  }

  // 한도를 모르면 %를 지어내지 않고 원래 단위로 보여 준다
  return series.unit === 'bytes'
    ? {
        measure: (value) => value / 1024 ** 3,
        format: (measured) => measured.toFixed(1),
        unit: 'GB',
        warning: null,
      }
    : {
        measure: (value) => value,
        format: (measured) => measured.toFixed(2),
        unit: 'cores',
        warning: null,
      }
}

/** 주의 기준이 한도의 몇 %인지. 한도나 기준이 없으면 null */
function warningPercent({ capacity, warning }: ResourceSeries) {
  if (capacity == null || capacity <= 0 || warning == null) return null
  return Math.round((warning / capacity) * 100)
}

/**
 * 카드 오른쪽 위 한 줄 (#233).
 *
 * 주의 기준을 아는 지표(CPU, 메모리, DB 커넥션)는 `주의 기준: 70%`처럼 한도 대비 퍼센트만 적는다.
 * 기준을 넘었는지는 선 색(`raised`)이 보여 준다. 커넥션도 개수(140) 대신 %로 적어 카드끼리 같게 둔다.
 * 기준이 없는 지표(디스크 읽기)는 같은 꼴로 `1시간 최대: 49 MB/s`를 단위와 함께 적는다.
 */
function toNote(
  scale: Scale,
  peak: number | null,
  stopped: boolean,
  warning: number | null,
): string {
  if (peak === null) return '수집된 값이 없습니다'
  const max = `1시간 최대: ${withUnit(scale.format(scale.measure(peak)), scale.unit)}`
  if (stopped) return `수집 중단 / ${max}`
  return warning === null ? max : `주의 기준: ${warning}%`
}

/** 값과 단위. %는 붙여 쓰고 나머지(MB/s, / 200)는 띄운다 */
function withUnit(value: string, unit: string) {
  return unit === '%' ? `${value}%` : `${value} ${unit}`
}

/** 마지막 점이 조회 끝 시각에서 너무 떨어졌는지 */
function isStale(points: NonNullable<ResourceSeries['points']>, window: ResourcesResponse) {
  const lastAt = Date.parse(points.at(-1)?.time ?? '')
  const to = Date.parse(window.to ?? '')
  const stepSeconds = window.stepSeconds ?? 0
  if (!Number.isFinite(lastAt) || !Number.isFinite(to) || stepSeconds <= 0) return false
  return to - lastAt > STALE_STEPS * stepSeconds * 1000
}

/**
 * 점을 시간 격자에 올려 스파크라인 칸으로 만든다. 값이 없는 칸은 `null`이다.
 * 한 칸에 점이 여러 개면 최대값을 쓴다. 평균을 쓰면 짧게 튄 구간이 묻힌다.
 */
function toSamples(
  series: ResourceSeries,
  window: ResourcesResponse,
  peak: number | null,
  scale: Scale,
): (ResourceSample | null)[] {
  const from = Date.parse(window.from ?? '')
  const to = Date.parse(window.to ?? '')
  const slots: (ResourceSample | null)[] = Array.from({ length: SPARKLINE_SLOTS }, () => null)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || peak === null) return slots

  const slotMs = (to - from) / SPARKLINE_SLOTS
  for (const point of series.points ?? []) {
    const at = Date.parse(point.time ?? '')
    if (!Number.isFinite(at) || typeof point.value !== 'number') continue
    const index = Math.min(Math.floor((at - from) / slotMs), SPARKLINE_SLOTS - 1)
    if (index < 0) continue
    const ratio = peak === 0 ? 0 : point.value / peak
    const current = slots[index]
    if (current === null || ratio > current.ratio) {
      slots[index] = {
        at,
        ratio,
        displayValue: `${scale.format(scale.measure(point.value))} ${scale.unit}`,
      }
    }
  }
  return slots
}
