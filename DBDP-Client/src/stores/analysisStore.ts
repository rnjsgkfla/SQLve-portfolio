import { create } from 'zustand'

import type { AnalysisResult } from '@/api/types'

import { nextUnnamedName } from './unnamedQuery'

/**
 * SQL 분석 결과 화면 상태.
 *
 * 결과를 받으면 `/analysis`가 SQL 입력 화면 대신 결과 화면을 보여 준다. `SQL 수정`을 누르면 결과를
 * 비워 입력 화면으로 돌아간다(작성 중인 SQL은 `sqlDraftStore`에 그대로 있다).
 *
 * 고른 후보와 고른 실행계획 노드도 여기에 둔다. 결과 화면의 여섯 컴포넌트가 같은 값을 쓰기 때문이다.
 */
interface AnalysisState {
  /** 분석 결과. 아직 분석하지 않았으면 null */
  result: AnalysisResult | null
  /** 고른 개선 후보 id. 고르기 전이면 null (1순위 후보를 보여 준다) */
  pickedCandidateId: string | null
  /** 고른 실행계획 노드 id. 고르기 전이면 null (우선 확인 1번 노드를 보여 준다) */
  pickedNodeId: string | null
  /**
   * 지금 결과의 쿼리 이름을 프론트가 붙였는지(`261210_1`). 이 번호는 브라우저마다 따로 세서
   * 사람이 다르면 겹치므로 **보고서 제목으로 보내지 않는다**. 보고서 제목은 백엔드가
   * 보고서 번호와 같은 그날 순번으로 짓는다(Server#251)
   */
  unnamed: boolean
  /**
   * 보고서로 내보낸 분석 → 만든 보고서 번호. 결과 화면에 다시 돌아오면 `보고서로 내보내기` 대신
   * `보고서 보러 가기`로 그 보고서에 보낸다(같은 보고서가 쌓이지 않게). SQL 수정으로 결과를 비워도 남긴다
   */
  exportedReports: Record<string, string>
  /** 결과를 넣는다. 이름이 없으면 번호를 붙이고, 고른 후보와 노드는 초기화한다 */
  setResult: (result: AnalysisResult) => void
  /** 결과를 비워 SQL 입력 화면으로 돌아간다 */
  clearResult: () => void
  /** 후보를 고른다. 실행계획은 원본 고정이라 고른 노드는 그대로 둔다 */
  pickCandidate: (candidateId: string) => void
  pickNode: (nodeId: string) => void
  /** 분석을 보고서로 내보냈음을 기록한다 */
  markExported: (analysisId: string, reportId: string) => void
}

export const useAnalysisStore = create<AnalysisState>()((set) => ({
  result: null,
  pickedCandidateId: null,
  pickedNodeId: null,
  unnamed: false,
  exportedReports: {},
  setResult: (result) => {
    const named = result.queryName.trim().length > 0
    // 이름을 만들면서 순번이 올라가므로 `set` 밖에서 한 번만 부른다
    const queryName = named ? result.queryName : nextUnnamedName()
    set({
      result: named ? result : { ...result, queryName },
      unnamed: !named,
      pickedCandidateId: null,
      pickedNodeId: null,
    })
  },
  clearResult: () =>
    set({ result: null, unnamed: false, pickedCandidateId: null, pickedNodeId: null }),
  pickCandidate: (candidateId) => set({ pickedCandidateId: candidateId }),
  pickNode: (nodeId) => set({ pickedNodeId: nodeId }),
  markExported: (analysisId, reportId) =>
    set((state) => ({ exportedReports: { ...state.exportedReports, [analysisId]: reportId } })),
}))
