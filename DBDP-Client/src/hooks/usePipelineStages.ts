import { useQuery } from '@tanstack/react-query'

import type { StageCode } from '@/api/analysisEvents'
import { api } from '@/api/client'

export interface PipelineStage {
  stage: StageCode
  label: string
  description: string
}

/** 단계 이름을 받지 못했을 때 쓴다. 이름이 없다고 진행을 못 보여 주면 안 된다 */
const FALLBACK: PipelineStage[] = [
  { stage: 'INPUT_RECEIVED', label: '접수', description: 'SQL을 확인하고 분석을 시작합니다.' },
  {
    stage: 'PLAN_ESTIMATED',
    label: '예상 실행계획',
    description: '쿼리를 실행하지 않고 예상 실행계획을 가져옵니다.',
  },
  {
    stage: 'PLAN_MEASURED',
    label: '실측 실행계획',
    description: '쿼리를 실제로 실행해 측정합니다.',
  },
  {
    stage: 'DIAGNOSIS',
    label: 'AI 진단',
    description: '실행계획과 스키마 정보로 병목 원인을 진단합니다.',
  },
  {
    stage: 'VERIFICATION',
    label: 'Rewrite 분기',
    description: '튜닝이 필요하면 Rewrite를 호출합니다. 대상이 아니면 건너뜁니다.',
  },
  { stage: 'REPORT', label: '보고서', description: '진단 결과를 보고서로 만듭니다.' },
  { stage: 'DONE', label: '완료', description: '분석이 끝났습니다.' },
]

/** GET /api/pipeline/stages: 분석 단계의 순서와 이름. 배포할 때만 바뀐다 */
export function usePipelineStages(): PipelineStage[] {
  const { data } = useQuery({
    queryKey: ['pipelineStages'],
    queryFn: async () => {
      const { data: stages } = await api.GET('/api/pipeline/stages')
      if (!stages) throw new Error('분석 단계를 불러오지 못했습니다.')
      return stages
        .flatMap(({ stage, label, description, seq }) =>
          stage
            ? [{ stage, label: label ?? stage, description: description ?? '', seq: seq ?? 0 }]
            : [],
        )
        .toSorted((a, b) => a.seq - b.seq)
    },
    staleTime: Infinity,
    retry: false,
  })
  return data && data.length > 0 ? data : FALLBACK
}
