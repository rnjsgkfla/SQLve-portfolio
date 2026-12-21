import { useEffect } from 'react'
import { useBlocker } from 'react-router'
import { toast } from 'sonner'

import { ROUTES } from '@/constants/routes'
import { useExportReport } from '@/hooks/useReports'
import { useAnalysisStore } from '@/stores/analysisStore'

/**
 * 저장하지 않은 분석 결과가 있는지. 렌더 때 받은 값이 아니라 store에서 바로 읽는다.
 *
 * `보고서로 내보내기`는 `markExported()` 바로 뒤에 보고서 화면으로 이동하는데, 그 사이에는 아직
 * 다시 그려지지 않아 렌더 때의 값으로 보면 "저장 안 됨"으로 보인다. 그러면 자기가 만든 보고서로
 * 가는 길을 스스로 막는다.
 */
function unsavedResult() {
  const { result, exportedReports } = useAnalysisStore.getState()
  if (result === null || exportedReports[result.id]) return null
  return result
}

export interface UnsavedAnalysisGuard {
  /** 확인 창을 띄울지. 떠나려는 이동을 막아 둔 상태다 */
  open: boolean
  /** 보고서로 저장하는 중. 창을 닫지 못하게 하고 버튼을 잠근다 */
  pending: boolean
  /** 보고서로 내보낸 뒤 원래 가려던 화면으로 간다 */
  save: () => void
  /** 저장하지 않고 원래 가려던 화면으로 간다 (결과는 화면을 떠날 때 비운다) */
  discard: () => void
  /** 이동을 취소하고 결과 화면에 머문다 */
  stay: () => void
}

/**
 * 보고서로 내보내지 않은 분석 결과를 들고 SQL 분석 화면을 떠나려 할 때 한 번 묻는다.
 *
 * 분석 결과는 메모리(`analysisStore`)에만 있고 화면을 떠나면 비우므로(`AnalysisPage`), 묻지 않으면
 * 몇 분 걸린 분석이 탭 한 번에 사라진다. 보고서로 내보낸 분석은 서버에 남아 다시 볼 수 있으니 묻지 않는다.
 *
 * 다루는 길은 둘이다.
 * - 앱 안에서의 이동(상단 메뉴, 뒤로 가기): `useBlocker`로 막고 저장 / 삭제를 고르게 한다
 * - 새로고침, 탭 닫기: 브라우저가 자체 경고창만 허용해 `beforeunload`로 띄운다. 이쪽은 저장을
 *   고를 수 없다(브라우저가 커스텀 창과 그 사이의 요청을 막는다). 새로고침하면 결과도 사라진다
 *
 * 결과 화면 안에서 누르는 `SQL 수정`은 막지 않는다. 고쳐서 다시 분석하는 흐름이라 그때마다 물으면
 * 분석을 되풀이할 수 없다.
 */
export function useUnsavedAnalysisGuard(): UnsavedAnalysisGuard {
  const exportReport = useExportReport()

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    // 같은 화면 안에서 검색 파라미터만 바뀌는 이동(`?db=`)은 결과를 지우지 않는다
    if (currentLocation.pathname === nextLocation.pathname) return false
    // 세션이 끊겨 로그인 화면으로 밀려나는 길은 막지 않는다. 그 상황에서는 저장도 401로 실패한다
    if (nextLocation.pathname === ROUTES.LOGIN) return false
    return unsavedResult() !== null
  })

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (unsavedResult() === null) return
      // 문구는 브라우저가 정한다. 크롬은 preventDefault만으로 경고창을 띄운다
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  function save() {
    const result = unsavedResult()
    // 창이 열린 사이에 저장됐으면(두 번 눌림) 그냥 보낸다
    if (result === null) {
      blocker.proceed?.()
      return
    }
    exportReport.mutate(
      {
        analysisId: result.id,
        // 프론트가 붙인 이름(`261210_1`)은 이 브라우저가 센 번호라 제목으로 보내지 않는다.
        // 비우면 백엔드가 보고서 번호와 같은 그날 순번으로 짓는다 (`AnalysisActions`와 같은 규칙)
        title: useAnalysisStore.getState().unnamed ? undefined : result.queryName,
      },
      {
        onSuccess: ({ reportId, displayNo }) => {
          useAnalysisStore.getState().markExported(result.id, reportId)
          toast.success('분석 결과를 보고서로 저장했습니다.', { description: displayNo })
          blocker.proceed?.()
        },
        // 창을 그대로 두어 다시 저장하거나 삭제를 고를 수 있게 한다
        onError: (error) =>
          toast.error('보고서를 만들지 못했습니다.', { description: error.message }),
      },
    )
  }

  return {
    open: blocker.state === 'blocked',
    pending: exportReport.isPending,
    save,
    discard: () => blocker.proceed?.(),
    stay: () => blocker.reset?.(),
  }
}
