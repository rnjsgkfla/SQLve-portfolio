import { useNavigate } from 'react-router'

import type { AnalysisSource } from '@/api/analysisSource'
import { ROUTES } from '@/constants/routes'
import { useAnalysisStore } from '@/stores/analysisStore'
import { useDatabaseStore } from '@/stores/databaseStore'
import { useSqlDraftStore } from '@/stores/sqlDraftStore'

import { withDatabase } from './useDatabaseParam'

/**
 * 고른 쿼리를 채운 상태로 SQL 분석 화면을 연다.
 *
 * 대시보드의 슬로우 쿼리, 튄 구간 원인 쿼리, ERD 맵의 관련 슬로우 쿼리가 함께 쓴다.
 * 전에 본 분석 결과가 남아 있으면 SQL 입력 화면 대신 그 결과가 보이므로 결과를 비우고 넘어간다.
 */
export function useOpenAnalysis() {
  const navigate = useNavigate()
  const load = useSqlDraftStore((state) => state.load)
  const clearResult = useAnalysisStore((state) => state.clearResult)
  const databaseId = useDatabaseStore((state) => state.selectedDatabaseId)

  return function openAnalysis(
    { sql, sqlRef }: AnalysisSource,
    queryName: string = '',
    /**
     * 쿼리를 분석할 DB. 생략하면 지금 고른 DB다.
     * 주면 그 DB를 골라 연다. 입력 화면에 보이는 DB와 실제로 분석하는 DB가 늘 같게 하려는 것이다
     */
    targetId?: string,
  ) {
    load({ queryName, sql, sqlRef })
    clearResult()
    void navigate(withDatabase(ROUTES.ANALYSIS, targetId ?? databaseId))
  }
}
