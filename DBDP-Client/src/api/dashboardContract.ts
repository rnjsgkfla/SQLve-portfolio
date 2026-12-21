import type { components } from './schema'
import type { DashboardOverview, ErdMap, ResponsePoints, TopQueries } from './types'

/**
 * 대시보드·ERD 맵 응답을 손으로 쓴 타입(`src/api/types.ts`)으로 받는 자리.
 *
 * 경로·요청·오류는 생성 타입(`schema.d.ts`)을 쓰지만, **본문 타입만** 손으로 쓴 것을 쓴다.
 *
 * **생성 타입은 모든 필드가 `?`다.** 백엔드가 `required`를 적지 않아서인데, 실제로는 항상
 * 온다. 그대로 쓰면 화면 전체가 `?.`와 빈값 분기로 덮인다. 비어 있을 수 있는 값
 * (`fullSql`, `rows`, `lastAnalyze`, 추이의 `null` 칸)은 `types.ts`에서 `| null`로 따로 적어 뒀다.
 *
 * **스펙이 실제 응답보다 느슨한** 경우라, 좁히는 쪽으로 단언한다. 백엔드가 `required`를
 * 적어 주면 이 자리를 지운다.
 */
export function asDashboardOverview(
  data: components['schemas']['DashboardOverview'],
): DashboardOverview {
  return data as unknown as DashboardOverview
}

/** `asDashboardOverview`와 같은 이유로 좁힌다 */
export function asErdMap(data: components['schemas']['ErdMap']): ErdMap {
  return data as unknown as ErdMap
}

/**
 * 응답시간 산점도·Top 3도 같은 이유(생성 타입이 모두 `?`)로 좁힌다.
 *
 * 비어 있을 수 있는 값(`averageMs`·`maxMs`·`sqlRef`)은 `types.ts`에서 `| null`로 적어 뒀다.
 */
export function asResponsePoints(data: components['schemas']['ResponsePoints']): ResponsePoints {
  return data as unknown as ResponsePoints
}

export function asTopQueries(data: components['schemas']['TopQueries']): TopQueries {
  return data as unknown as TopQueries
}
