import { create } from 'zustand'

import { DEFAULT_POLICY_ID } from '@/constants/analysisPolicies'

/** 의도는 필수다(#202). 공백만 적으면 비어 있는 것으로 본다 */
export function hasIntent(intent: string) {
  return intent.trim() !== ''
}

/**
 * SQL 입력 화면에서 작성 중인 쿼리.
 * 분석 결과 화면의 쿼리 이름 표시, `SQL 수정`으로 돌아왔을 때 같은 SQL 채우기에 함께 쓴다.
 */
interface SqlDraftState {
  /**
   * 쿼리 이름. 사용자는 적을 수 없고, 다른 화면이나 SQL 불러오기로 가져온 쿼리의 이름만 들어온다.
   * 직접 쓴 SQL이면 비어 있고 백엔드가 이름을 지어 준다
   */
  queryName: string
  /** 이 쿼리로 무엇을 하려는지 사용자가 직접 적는 설명. 필수이고(#202) 분석 요청의 `intent`로 보낸다 */
  intent: string
  /** 작성 중인 SQL. `sqlRef`가 있으면 가져온 쿼리라 고칠 수 없다(서버가 가진 문장으로 분석) */
  sql: string
  /** 대시보드·ERD·보고서에서 가져온 쿼리의 참조. 분석할 때 원문 대신 보낸다. 직접 쓴 SQL이면 null */
  sqlRef: string | null
  policyId: string
  setQueryName: (queryName: string) => void
  setIntent: (intent: string) => void
  /** SQL을 직접 쓴다. 가져온 쿼리의 참조는 버린다 */
  setSql: (sql: string) => void
  /**
   * 고른 쿼리를 채운다. 다른 화면에서 가져오면 직전 쿼리의 의도는 함께 비운다.
   * 같은 화면(SQL 불러오기)에서는 사용자가 방금 적은 의도라 `keepIntent`로 남긴다
   */
  load: (
    draft: { queryName: string; sql: string; sqlRef: string | null },
    options?: { keepIntent?: boolean },
  ) => void
  setPolicyId: (policyId: string) => void
  /** 이름, 의도, SQL을 비운다. 고른 정책은 유지 */
  clear: () => void
}

export const useSqlDraftStore = create<SqlDraftState>()((set) => ({
  queryName: '',
  intent: '',
  sql: '',
  sqlRef: null,
  policyId: DEFAULT_POLICY_ID,
  setQueryName: (queryName) => set({ queryName }),
  setIntent: (intent) => set({ intent }),
  setSql: (sql) => set({ sql, sqlRef: null }),
  // 다른 쿼리를 가져왔으면 직전 쿼리의 의도는 더 이상 맞지 않는다
  load: (draft, options) => set(options?.keepIntent ? draft : { ...draft, intent: '' }),
  setPolicyId: (policyId) => set({ policyId }),
  clear: () => set({ queryName: '', intent: '', sql: '', sqlRef: null }),
}))
