import { useAnalysisStore } from './analysisStore'
import { useDatabaseStore } from './databaseStore'
import { useSqlDraftStore } from './sqlDraftStore'

/**
 * 로그인한 사용자가 바뀔 때 화면에 남은 **이전 사용자의 값**을 모두 비운다.
 *
 * store는 메모리에만 있어서 새로고침하면 사라지지만, 새로고침 없이 계정이 바뀌는 길이 둘 있다.
 * - 로그아웃 → 다른 계정으로 로그인
 * - 세션이 끊겨(401) 로그인 화면으로 돌아간 뒤 다른 계정으로 로그인
 *
 * 그래서 로그인·로그아웃 양쪽에서 부른다. 한쪽만 비우면 반대 길로 들어온 사용자에게
 * 앞사람의 SQL과 분석 결과, 내보낸 보고서 번호가 보인다.
 *
 * 처음 값으로 통째로 되돌린다(`getInitialState`). 비울 항목을 여기에 다시 적으면 store에
 * 값이 늘어날 때마다 빠뜨리게 된다.
 *
 * 쿼리 캐시(`queryClient.clear()`)는 부르는 쪽에서 함께 비운다. 여기서 `queryClient`를
 * 가져오면 테스트가 쓰는 QueryClient가 아니라 앱 전역 것을 비우게 된다.
 */
export function resetUserScopedStores() {
  // store마다 상태 타입이 달라 한 배열로 묶어 돌리면 setState 형이 맞지 않는다.
  // store를 더하면 여기에 한 줄을 추가한다
  useAnalysisStore.setState(useAnalysisStore.getInitialState(), true)
  useSqlDraftStore.setState(useSqlDraftStore.getInitialState(), true)
  useDatabaseStore.setState(useDatabaseStore.getInitialState(), true)
}
