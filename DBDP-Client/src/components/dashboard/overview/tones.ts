import type { ResponseTone } from '@/api/types'

/** 위젯 경고 색. 두 단계(주황, 빨강) */
export const TONE = {
  warning: '#f59a0c',
  critical: '#d93a3a',
} as const

/** 응답 시간 산점도의 평소 점. 분위수 띠 위에서도 보이도록 QUIET보다 한 단계 진하다 */
export const NORMAL_DOT = '#a7aeb8'

/** 산점도에서 평소 속도인 점. 느린 점(주황·빨강)이 도드라지게 연한 회색으로 둔다 */
export const QUIET = '#c3c8cf'

/** 응답 시간 점 색. 느린 정도(쿼리별 평소 대비)에 따라 칠한다. 최근 1시간과 실시간 5분 보기가 같이 쓴다 */
export const RESPONSE_DOT: Record<ResponseTone, string> = {
  normal: NORMAL_DOT,
  warn: TONE.warning,
  critical: TONE.critical,
}

const TONE_ORDER: Record<ResponseTone, number> = { normal: 0, warn: 1, critical: 2 }

/**
 * 그리는 순서로 줄 세운 응답 시간 점. 평소 점부터 그려 느린 점(주황, 빨강)이 같은 자리의 회색 점에
 * 가려지지 않게 한다. 최근 1시간과 실시간 5분 보기가 같이 쓴다. 받은 배열은 바꾸지 않는다
 */
export function inDrawOrder<T extends { tone: ResponseTone }>(points: readonly T[]): T[] {
  return points.toSorted((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
}
