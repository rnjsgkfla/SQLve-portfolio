import type { ReportDetail, ReportStatus } from '@/api/report'

import { STATUS_META } from './reportFormat'

export type StepState = 'done' | 'current' | 'todo'
/** 결정 칸 색. `none`은 조치 불필요처럼 문제는 아니지만 진행하지 않는 결정 */
export type StepTone = 'good' | 'bad' | 'hold' | 'none' | 'plain'

export interface Step {
  label: string
  state: StepState
  /** 결정 칸만 쓴다. 승인·튜닝 시작은 초록, 반려는 빨강, 보류·조치 불필요는 회색 */
  tone: StepTone
}

const DECIDED_TONE: Partial<Record<ReportStatus, StepTone>> = {
  APPROVED: 'good',
  TUNING_STARTED: 'good',
  REJECTED: 'bad',
  NO_ACTION: 'none',
  HOLD: 'hold',
}

/** 튜닝 요청 흐름에만 있는 상태 */
const TUNING_FLOW: ReportStatus[] = ['TUNING_REQUESTED', 'TUNING_STARTED', 'NO_ACTION']
/** 승인 요청 흐름에만 있는 상태 */
const CANDIDATE_FLOW: ReportStatus[] = ['PENDING', 'APPROVED', 'REJECTED']

/**
 * 보고서가 지나온 단계. 검증된 후보가 있으면 `요청 전 → 승인 대기 → 승인`, 없으면 `요청 전 → 튜닝 대기 →
 * 튜닝 시작`이다. 결정이 나면 마지막 칸 이름이 실제 결정(반려, 보류, 조치 불필요 …)으로 바뀐다.
 */
export function reportSteps({ meta, report }: ReportDetail): Step[] {
  const { status } = meta
  // 요청 전·보류의 흐름은 승인 가능한 후보가 있는지로 정한다. 요청 전·보류는 두 흐름 모두에 있어서 상태만으로는 알 수 없다.
  // 한쪽 흐름에만 있는 상태는 그 흐름을 따른다(칸 이름이 상태 이름과 어긋나지 않게)
  const tuning = TUNING_FLOW.includes(status)
    ? true
    : CANDIDATE_FLOW.includes(status)
      ? false
      : !(report.rewrite.candidate && report.approval_target?.verified)
  const wait = tuning ? 'TUNING_REQUESTED' : 'PENDING'
  const decided = DECIDED_TONE[status]
  const at = status === 'DRAFT' ? 0 : decided ? 2 : 1

  const labels = [
    STATUS_META.DRAFT.label,
    STATUS_META[wait].label,
    decided ? STATUS_META[status].label : STATUS_META[tuning ? 'TUNING_STARTED' : 'APPROVED'].label,
  ]
  return labels.map((label, index) => ({
    label,
    // 결정이 난 칸은 진행 중이 아니라 끝난 칸이다
    state: index < at || (decided && index === at) ? 'done' : index === at ? 'current' : 'todo',
    tone: index === 2 && decided ? decided : 'plain',
  }))
}
