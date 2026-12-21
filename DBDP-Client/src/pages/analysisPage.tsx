import { useEffect } from 'react'

import { analysisRef } from '@/api/analysisSource'
import { AnalysisResultView } from '@/components/analysis/result/analysisResultView'
import { UnsavedAnalysisDialog } from '@/components/analysis/result/unsavedAnalysisDialog'
import { SqlInputPanel } from '@/components/analysis/sqlInput/sqlInputPanel'
import { NoDatabaseMessage } from '@/components/dashboard/tabMessage'
import { useUnsavedAnalysisGuard } from '@/hooks/useUnsavedAnalysisGuard'
import { useAnalysisStore } from '@/stores/analysisStore'
import { useDatabaseStore } from '@/stores/databaseStore'
import { useSqlDraftStore } from '@/stores/sqlDraftStore'

/**
 * SQL 분석. 한 경로(`/analysis`)에서 SQL 입력 화면과 분석 결과 화면을 바꿔 가며 보여 준다.
 *
 * 분석을 실행해 결과를 받으면 결과 화면으로 바뀌고, `SQL 수정`을 누르면 결과를 비워 입력 화면으로
 * 돌아간다(작성 중인 SQL은 `sqlDraftStore`에 그대로 있다). 결과는 메모리에만 있어 새로고침하면
 * 사라진다. 결과에 주소를 주는 건(예: `/analysis/:analysisId`) 분석 API가 나오면 정한다.
 *
 * 다른 탭으로 나가면 결과를 비워, 다시 들어왔을 때 지난 결과가 아니라 새 SQL 입력 화면에서
 * 시작한다. 보고서로 내보내지 않은 결과를 들고 나가려 할 때는 `useUnsavedAnalysisGuard`가
 * 먼저 저장할지 묻는다.
 *
 * 분석 대상 DB를 고르기 전에는(주소로 바로 들어온 경우) 입력 화면 대신 안내를 보여 준다.
 */
export function AnalysisPage() {
  const result = useAnalysisStore((state) => state.result)
  const clearResult = useAnalysisStore((state) => state.clearResult)
  const databaseId = useDatabaseStore((state) => state.selectedDatabaseId)

  const loadDraft = useSqlDraftStore((state) => state.load)
  // 저장하지 않은 결과를 들고 떠나려 하면 이동을 막고 저장 / 삭제를 묻는다
  const guard = useUnsavedAnalysisGuard()

  function handleEditSql() {
    // 대시보드 참조는 30분이면 만료되므로, 다시 분석할 때는 이 분석의 참조를 쓴다
    if (result?.sqlMasked) {
      loadDraft({
        queryName: useSqlDraftStore.getState().queryName,
        sql: result.sql,
        sqlRef: analysisRef(result.id),
      })
    }
    clearResult()
  }

  /*
    결과를 보다 화면을 떠나면 결과와 작성하던 SQL·의도를 모두 비운다. 다른 탭에 다녀오면 지난
    분석이 아니라 새 분석부터 시작한다. 저장하지 않은 결과는 `guard`가 떠나기 전에 이미 물었고,
    내보낸 보고서 번호(`exportedReports`)는 남긴다.

    결과가 없으면(아직 분석 전) 아무것도 비우지 않는다. 쓰던 SQL을 날리지 않으려는 것이고,
    대시보드·ERD에서 쿼리를 불러와 들어온 경우와 마운트 직후 정리 함수를 한 번 불러 보는
    StrictMode(개발 모드)에서도 불러온 쿼리가 지워지지 않는다
  */
  useEffect(
    () => () => {
      if (useAnalysisStore.getState().result === null) return
      useAnalysisStore.getState().clearResult()
      useSqlDraftStore.getState().clear()
    },
    [],
  )

  // 화면을 바꿀 때는 맨 위부터 보여 준다. 라우터 이동이 아니라 같은 경로에서 내용만 바뀌는 거라
  // 스크롤 위치가 그대로 남는다 (긴 결과 화면을 보다 `SQL 수정`을 누르면 중간부터 보인다)
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [result])

  if (result) {
    return (
      <>
        <AnalysisResultView result={result} onEditSql={handleEditSql} />
        <UnsavedAnalysisDialog {...guard} />
      </>
    )
  }

  if (databaseId === null) {
    return (
      <div className="h-[calc(100svh-var(--spacing-header)-3rem)] min-h-120">
        <NoDatabaseMessage />
      </div>
    )
  }

  // 화면 높이에 맞춰 에디터를 채운다: 100svh - 헤더(--spacing-header). 결과 화면처럼 main 여백(-m-6)을
  // 걷어 내고 회색 바탕을 화면 끝까지 깐 뒤, 같은 여백(p-6) 안에 흰 카드를 띄운다
  return (
    <div className="-m-6 h-[calc(100svh-var(--spacing-header))] min-h-132 bg-result-canvas p-6">
      <SqlInputPanel />
    </div>
  )
}
