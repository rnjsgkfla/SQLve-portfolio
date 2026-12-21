import type { CandidateMetrics } from '@/api/types'

/** 비교에 쓰는 네 지표. 후보별 개선 효과 그래프의 묶음 순서이기도 하다 */
export type MetricKey = 'execMs' | 'diskReadBlocks' | 'bufferHitBlocks' | 'maxQError'

export const METRIC_LABELS: Record<MetricKey, { title: string; unit: string }> = {
  execMs: { title: '실행시간', unit: 's' },
  diskReadBlocks: { title: 'DB 디스크 읽기', unit: '블록' },
  bufferHitBlocks: { title: '버퍼 조회', unit: '블록' },
  maxQError: { title: '최대 추정 오차', unit: 'q-error' },
}

export const METRIC_KEYS: readonly MetricKey[] = [
  'execMs',
  'diskReadBlocks',
  'bufferHitBlocks',
  'maxQError',
]

/** 실행시간: `12.4 s`, 1초 미만은 소수 둘째 자리까지 (`0.18 s`). 와이어프레임 v7과 같다 */
export function formatExecTime(execMs: number) {
  const seconds = execMs / 1000
  return `${seconds.toFixed(seconds < 1 ? 2 : 1)} s`
}

/** 노드 시간: `317 ms`, `96.3 s` */
export function formatDuration(ms: number) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

/** 실행계획 노드 안의 좁은 칸에 쓰는 자체 시간: `317ms`, `96.3s` */
export function formatNodeTime(ms: number) {
  return formatDuration(ms).replace(' ', '')
}

/** 전체 대비 비중: `91.1%`, 0.1 미만은 `<0.1%` */
export function formatPercent(percent: number) {
  return `${percent < 0.1 ? '<0.1' : percent.toFixed(1)}%`
}

export function formatBytes(bytes: number) {
  if (bytes <= 0) return '0 KB'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** 막대 위에 붙는 짧은 값: `1.29M`, `101K`, `63,386` */
export function formatCompact(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 100_000) return `${Math.round(value / 1000)}K`
  return value.toLocaleString('ko-KR')
}

/** 지표 값 하나를 막대 라벨용 문자열로. 실행시간만 초로 바꾼다 */
export function formatMetricValue(key: MetricKey, metrics: CandidateMetrics) {
  const value = metrics[key]
  if (value === null) return '—'
  if (key === 'execMs') return formatExecTime(value)
  // 추정 오차는 배수라 소수 셋째 자리(`23.129`)까지 둘 필요가 없다. 10배 미만만 첫째 자리까지
  if (key === 'maxQError') return value < 10 ? value.toFixed(1) : formatCompact(Math.round(value))
  return formatCompact(value)
}

/** 원본 대비 감소율: `−92%`. 늘었으면 `+8%` */
export function formatDelta(value: number, baseline: number | null) {
  if (baseline === null || baseline === 0) return '—'
  const percent = Math.round((1 - value / baseline) * 100)
  // 빼기 기호(U+2212)를 써서 하이픈보다 또렷하게 보이게 한다
  return percent >= 0 ? `−${percent}%` : `+${-percent}%`
}

/** 추정 오차: `63,386`. 계산하지 못했으면 `—` */
export function formatQError(qError: number | null) {
  if (qError === null) return '—'
  return Math.round(qError).toLocaleString('ko-KR')
}

/** 생성 시각: `14:32` (한국 시간) */
export function formatKstTime(createdAt: string) {
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('ko-KR', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/**
 * 지표마다 가장 좋은(값이 가장 작은) 후보 id. 측정 전 후보는 빼고, 원본 값이 없거나 원본보다 나은 후보가
 * 없으면 null. 값이 같으면 앞 후보를 고른다. 그래프에서 이 후보의 감소율 배지를 진하게 보여 준다.
 */
export function bestCandidateId(
  candidates: readonly { id: string; metrics: CandidateMetrics | null }[],
  base: number | null,
  key: MetricKey,
): string | null {
  const measured = candidates.filter((candidate) => (candidate.metrics?.[key] ?? null) !== null)
  if (base === null || measured.length === 0) return null
  const best = measured.reduce((a, b) => (a.metrics![key]! <= b.metrics![key]! ? a : b))
  return best.metrics![key]! < base ? best.id : null
}
