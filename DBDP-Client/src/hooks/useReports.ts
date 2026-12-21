import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type {
  ReportDecisionChoice,
  ReportDetail,
  ReportExportResponse,
  ReportListResponse,
  ReportScope,
} from '@/api/report'
import { getJson, postJson } from '@/api/request'

/**
 * 보고서 API 훅. 배포 백엔드의 보고서 API(목록·상세·내보내기·요청·취소·결정)를 부른다.
 *
 * 화면 타입(src/api/report.ts)이 `report`(Report Builder JSON)를 OpenAPI 생성 타입(`JsonNode`)보다
 * 자세히 적고 있어 `api` 클라이언트 대신 `getJson`, `postJson`을 쓴다.
 */

const REPORTS_KEY = ['reports'] as const

/**
 * 한 번에 받는 보고서 수. 백엔드 기본값은 20개라 그대로 두면 21번째부터 목록에서 빠진다.
 * 화면이 아직 페이지를 나누지 않으므로 백엔드 최대값(100)으로 받는다.
 */
const LIST_SIZE = 100

/** GET /api/reports?scope=: 목록과 상태별 건수 */
export function useReports(scope: ReportScope) {
  return useQuery(reportListQuery(scope))
}

function reportListQuery(scope: ReportScope) {
  return {
    queryKey: [...REPORTS_KEY, 'list', scope],
    queryFn: () => getJson<ReportListResponse>(`/api/reports?scope=${scope}&size=${LIST_SIZE}`),
  }
}

/** GET /api/reports/{reportId}: 상세 (`meta`, `report`, `decisions`) */
export function useReport(reportId: string) {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'detail', reportId],
    queryFn: () => getJson<ReportDetail>(`/api/reports/${encodeURIComponent(reportId)}`),
  })
}

/**
 * POST /api/analyses/{analysisId}/report/export: SQL 분석 결과를 보고서로 내보낸다.
 * 응답은 `{ reportId, displayNo }`이고, 이미 내보낸 분석이면 그 보고서를 돌려준다(새로 만들면 201, 있으면 200).
 *
 * `/report`(끝에 `/export` 없음)는 "보고서 다시 만들기" API라 응답 모양이 다르다. 그쪽을 부르면
 * `reportId`가 최상위에 없어 `/reports/undefined`로 이동한다(#97).
 *
 * SQL은 백엔드가 분석에서 꺼내므로 보내지 않는다.
 */
export function useExportReport() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ analysisId, title }: { analysisId: string; title?: string }) =>
      postJson<ReportExportResponse>(
        `/api/analyses/${encodeURIComponent(analysisId)}/report/export`,
        { title },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REPORTS_KEY }),
  })
}

/**
 * 응답이 새 상세라 상세 캐시를 바로 바꾸고 목록은 다시 받는다.
 *
 * 실패해도 상세를 다시 받는다. 409(`REPORT_STALE` 다른 사람이 먼저 바꿈, `REPORT_NOT_WAITING` 이미 결정됨)면
 * 화면이 옛 상태라서, 새로 받아야 하단 바가 지금 상태로 바뀐다.
 */
function useReportMutation<T>(reportId: string, path: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: T) =>
      postJson<ReportDetail>(`/api/reports/${encodeURIComponent(reportId)}/${path}`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData([...REPORTS_KEY, 'detail', reportId], detail)
      void queryClient.invalidateQueries({ queryKey: [...REPORTS_KEY, 'list'] })
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: REPORTS_KEY })
    },
  })
}

/** `POST /api/reports/{reportId}/decision` 본문 */
export interface ReportDecisionBody {
  choice: ReportDecisionChoice
  comment: string
  /** 보고 있던 보고서 버전(`meta.reportVersion`). 백엔드 필수값 */
  reportVersion: number
  /** 보고 있던 승인 대상 해시(`report.approval_target.target_hash`). 후보가 없으면 null */
  targetHash: string | null
  /**
   * APPROVE에서 승인할 후보 ID (DBDP-Server #260, `candidates[].candidateId`). 없으면 요청 때 고른 후보.
   * 이 보고서의 후보가 아니면 400, 검증을 통과하지 않은 후보면 409 REPORT_NOT_VERIFIED
   */
  candidateId?: string
}

/** POST /api/reports/{reportId}/request: 개발자가 DBA에게 요청한다 (메모는 선택) */
export function useRequestReport(reportId: string) {
  return useReportMutation<{ memo: string }>(reportId, 'request')
}

/** POST /api/reports/{reportId}/request/cancel: 결정 전에 요청을 거둔다 (요청 전으로 돌아간다) */
export function useCancelRequest(reportId: string) {
  return useReportMutation<Record<string, never>>(reportId, 'request/cancel')
}

/**
 * POST /api/reports/{reportId}/decision: DBA가 결정한다.
 * 백엔드는 `reportVersion`·`targetHash`가 지금 보고서와 다르면 409 `REPORT_STALE`로 막는다
 * (보고 있던 것과 다른 후보를 승인하지 않게).
 */
export function useDecideReport(reportId: string) {
  return useReportMutation<ReportDecisionBody>(reportId, 'decision')
}
