/**
 * 라우터 경로 상수.
 * 라우트 정의(src/app/router.tsx)와 링크·이동에서 경로 문자열을 직접 쓰지 않고 이 값을 사용한다.
 *
 * 경로 파라미터가 필요한 라우트는 정의용 패턴과 이동용 함수를 함께 둔다.
 * 예) ANALYSIS_DETAIL: '/analysis/:analysisId'
 *     toAnalysisDetail: (id: string) => `/analysis/${id}`
 */
export const ROUTES = {
  ROOT: '/',
  LOGIN: '/login',
  DATABASE_SELECT: '/databases',
  DASHBOARD: '/dashboard',
  ERD_MAP: '/erd-map',
  ANALYSIS: '/analysis',
  REPORTS: '/reports',
  REPORT_DETAIL: '/reports/:reportId',
  NOT_FOUND: '*',
} as const

/** 보고서 상세로 가는 주소. `scope`(내 보고서 / 받은 요청)를 넘기면 그 범위로 연다 */
export function toReportDetail(reportId: string, scope?: 'mine' | 'inbox') {
  const path = `/reports/${encodeURIComponent(reportId)}`
  return scope ? `${path}?scope=${scope}` : path
}

/**
 * ERD 맵으로 가는 주소. `table`을 넘기면 그 테이블을 골라 연다 (`/erd-map?table=inventory`).
 * 고른 DB(`?db=`)는 공통 레이아웃이 붙인다 (`@/hooks/useDatabaseParam`)
 */
export function toErdMap(table?: string | null) {
  return table ? `${ROUTES.ERD_MAP}?table=${encodeURIComponent(table)}` : ROUTES.ERD_MAP
}

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES]

/**
 * 고른 분석 대상 DB를 남기는 검색 파라미터 (`/dashboard?db=tpcds`).
 * 새로고침하거나 링크를 열어도 같은 DB로 돌아오게 한다 (`@/hooks/useDatabaseParam`).
 */
export const DB_PARAM = 'db'
