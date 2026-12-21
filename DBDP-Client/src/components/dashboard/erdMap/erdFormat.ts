import type { ErdJoin } from '@/api/types'

export function joinId(join: Pick<ErdJoin, 'source' | 'target'>) {
  return `${join.source}--${join.target}`
}

/**
 * 행 수를 한국어 단위로 줄인다: 2,880,404 → `288만 행`, 1.2억 → `1.2억 행`.
 * 한 번도 ANALYZE하지 않아 행 수를 모르면(null) `행 수 모름`.
 */
export function formatRows(rows: number | null) {
  if (rows === null) return '행 수 모름'
  if (rows >= 100_000_000) return `${trimZero((rows / 100_000_000).toFixed(1))}억 행`
  if (rows >= 10_000) return `${Math.round(rows / 10_000).toLocaleString('ko-KR')}만 행`
  return `${rows.toLocaleString('ko-KR')}행`
}

export function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${trimZero((bytes / 1024 ** 3).toFixed(1))} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2).toLocaleString('ko-KR')} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function formatSeconds(seconds: number) {
  return `${seconds.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} s`
}

export function formatQError(qError: number) {
  return Math.round(qError).toLocaleString('ko-KR')
}

/**
 * ISO-8601 시각을 한국 날짜(YYYY-MM-DD)로 바꾼다. 문자열을 자르지 않고 시간대를 맞춰서,
 * UTC(`Z`)로 받은 값도 한국 시간 기준 날짜로 보인다. 값이 없거나 읽을 수 없으면 `기록 없음`.
 */
export function formatKstDate(value: string | null) {
  if (!value) return '기록 없음'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '기록 없음'
  // sv-SE 로캘은 YYYY-MM-DD 형식으로 나온다
  return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
}

/**
 * 지난 시각을 `방금` / `5분 전` / `3시간 전` / `2일 전`으로 줄인다. 값이 없거나 읽을 수 없으면 null.
 * 마지막 ANALYZE처럼 "얼마나 오래됐는지"가 중요한 값에 쓴다.
 */
export function formatAgo(value: string | null, now = Date.now()) {
  if (!value) return null
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return null
  const minutes = Math.max(0, Math.floor((now - time) / 60_000))
  if (minutes < 1) return '방금'
  if (minutes < 60) return `${minutes}분 전`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}시간 전`
  return `${Math.floor(minutes / (60 * 24))}일 전`
}

/** 0~1 비율을 `38%`로. 0보다 크지만 1% 미만이면 `1% 미만`(0%로 보이면 없는 것으로 읽힌다) */
export function formatShare(ratio: number) {
  const percent = Math.round(ratio * 100)
  return ratio > 0 && percent < 1 ? '1% 미만' : `${percent}%`
}

function trimZero(value: string) {
  return value.endsWith('.0') ? value.slice(0, -2) : value
}
