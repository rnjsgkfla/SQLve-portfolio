import { useQuery } from '@tanstack/react-query'

import { getJson } from '@/api/request'

/**
 * ERD 맵 선택 테이블 지표 (DBDP-Server #231, PR #232의 `TableInsights`).
 * 서비스의 **운영 연결**에서 모은 최근 24시간 표본이다. 맵(스테이징 실행계획)과 출처가 다르다.
 *
 * 배포 서버 OpenAPI에 아직 없어 백엔드 DTO를 보고 적었다. 스펙에 들어오면 `api` 클라이언트와
 * `schema.d.ts` 타입으로 바꾼다.
 */
export interface TableInsights {
  /** `schema.table` */
  table: string
  /** 읽은 운영 연결 id. 운영 연결이 없으면 있는 연결 */
  connectionId: string
  /** 집계 기간(시간). 24 고정 */
  windowHours: number
  from: string
  to: string
  /** `LOCK_WAITING`(최근 1분 안에 락을 기다린 세션), `SEQ_SCAN_HEAVY`, `NEEDS_VACUUM` */
  badges: string[]
  /** 마지막 ANALYZE 시각(수동, 자동 중 최근). 모르면 null */
  lastAnalyzedAt: string | null
  /** DB 부하 비중. 실행 기록이 없으면 null */
  loadShare: { ratio: number; execMs: number; totalExecMs: number } | null
  /** 풀스캔 비율. 테이블 표본이 없으면 null */
  seqScan: {
    /** seq ÷ (seq + index). 스캔이 없으면 null */
    ratio: number | null
    seqScans: number
    idxScans: number
    /** 1시간 단위 24점(시작 시각 순). 스캔이 없거나 계산하지 못한 시간은 ratio null */
    points: { at: string; ratio: number | null }[]
  } | null
  /** 잠금 대기. 같은 세션의 연속 대기는 한 번으로 센다 */
  lockWaits: { count: number; totalWaitMs: number }
  /** dead tuple. 테이블 표본이 없으면 null */
  deadTuples: { count: number; ratio: number | null } | null
}

/**
 * GET /api/databases/{id}/erd-map/tables/{table}/insights.
 * `id`는 헤더에서 고른 서비스 id를 그대로 넣는다(서버가 운영 연결로 바꿔 읽는다).
 * 표본이 없으면 200에 값이 null이라 오류가 아니다.
 */
export function useTableInsights(databaseId: string | null, table: string | null) {
  return useQuery({
    queryKey: ['tableInsights', databaseId, table],
    queryFn: () =>
      getJson<TableInsights>(
        `/api/databases/${encodeURIComponent(databaseId!)}/erd-map/tables/${encodeURIComponent(table!)}/insights`,
      ),
    enabled: databaseId !== null && table !== null,
    // 최근 24시간 집계라 자주 바뀌지 않는다. 테이블을 오갈 때 다시 받지 않게 1분 둔다
    staleTime: 60 * 1000,
  })
}
