import type { StageCode } from '@/api/analysisEvents'
import type { PipelineStage } from '@/hooks/usePipelineStages'
import type { AnalysisRun } from '@/hooks/useRunAnalysis'

/** 진행 단계 하나(스테퍼의 원 하나). 시각은 실행을 누른 때부터의 ms */
export interface ProgressRow {
  stage: StageCode
  label: string
  state: 'waiting' | 'running' | 'done' | 'skipped' | 'failed'
  start: number | null
  end: number | null
  /** 단계 아래 글자: 걸린 시간(진행 중이면 계속 올라감), `건너뜀`, `실패`. 대기면 빈 문자열 */
  time: string
}

export interface ProgressView {
  title: string
  description: string
  /** 설명을 강조할지. `warn`은 연결 끊김 */
  tone: 'normal' | 'warn' | 'failed'
  elapsed: number
  rows: ProgressRow[]
}

/** `1:58`. 전체 경과와 오래 걸린 단계에 쓴다 */
export function formatClock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** 걸린 시간. 5초 미만은 `0.3 s`, 그 이상은 `1:46` */
export function formatDuration(ms: number) {
  return ms < 5000 ? `${(Math.max(0, ms) / 1000).toFixed(1)} s` : formatClock(ms)
}

/**
 * 취소는 바로 되지 않는다. 서버는 실측을 중간에 멈추지 못하고, AI 진단은 진행 중인 응답을 기다린다
 * (최대 30초). 멈춘 것처럼 보이지 않게 왜 기다리는지 알린다.
 */
function cancellingText(active: ProgressRow | undefined) {
  if (active?.state === 'running') {
    if (active.stage === 'PLAN_MEASURED') return '실행 중인 쿼리가 끝나면 멈춥니다.'
    if (active.stage === 'DIAGNOSIS')
      return 'AI 응답을 기다린 뒤 멈춥니다. 30초쯤 걸릴 수 있습니다.'
  }
  return '진행 중인 단계를 멈추고 있습니다.'
}

/**
 * 화면에 쓰는 단계 이름. 백엔드 `label`을 그대로 쓰되, 첫 단계 `접수`는 사용자가 하는 일로 읽히지
 * 않아 `SQL 확인`으로 바꿔 쓴다. 백엔드 `label`이 바뀌면 이 덮어쓰기는 지운다
 */
const LABEL_OVERRIDE: Partial<Record<StageCode, string>> = { INPUT_RECEIVED: 'SQL 확인' }

/** 진행 중인 단계의 제목. 없는 단계는 `<단계 이름> 중`으로 쓴다 */
const RUNNING_TITLE: Partial<Record<StageCode, string>> = {
  INPUT_RECEIVED: 'SQL을 확인하고 있어요',
  PLAN_ESTIMATED: '예상 실행계획을 가져오고 있어요',
  PLAN_MEASURED: '쿼리를 실제로 실행해 측정하고 있어요',
  DIAGNOSIS: 'AI가 병목 원인을 진단하고 있어요',
  VERIFICATION: '개선 후보를 찾고 있어요',
  REPORT: '보고서를 만들고 있어요',
}

/** 이벤트와 지금 시각으로 진행 창에 그릴 값을 만든다 */
export function toProgressView(
  run: AnalysisRun,
  stages: PipelineStage[],
  now: number,
): ProgressView {
  const elapsed = Math.max(0, (run.endedAt ?? now) - run.startedAt)
  const offsetOf = (at: string | undefined) => {
    const time = Date.parse(at ?? '')
    if (!Number.isFinite(time)) return null
    return Math.min(Math.max(time + run.clockSkewMs - run.startedAt, 0), elapsed)
  }
  const failed = run.failure !== null

  /** 앞 단계가 끝난 때. 이어서 시작하므로, 시작 이벤트를 못 받은 단계의 시작으로 쓴다 */
  let previousEnd = 0

  const rows = stages.flatMap(({ stage, label: serverLabel }): ProgressRow[] => {
    const label = LABEL_OVERRIDE[stage] ?? serverLabel
    // 완료는 결과 화면으로 넘어가므로 줄을 두지 않는다
    if (stage === 'DONE') return []
    const events = run.events.filter((event) => event.stage === stage)
    const started = events.find((event) => event.status === 'STARTED')
    const ended = events.find((event) => event.status !== 'STARTED')

    const end = ended ? offsetOf(ended.at) : started ? elapsed : null
    // 이으면서 받은 지난 단계는 끝 이벤트만 온다. 끝난 시각에 점으로 두면 0.0 s로 보인다
    const start = started ? offsetOf(started.at) : end !== null ? Math.min(previousEnd, end) : null
    if (end !== null) previousEnd = end
    const state = ended
      ? ended.status === 'SKIPPED'
        ? 'skipped'
        : ended.status === 'FAILED'
          ? 'failed'
          : 'done'
      : started
        ? failed
          ? 'failed'
          : 'running'
        : 'waiting'
    // 퍼센트나 남은 시간은 알 수 없으므로 지어내지 않는다. 걸린 시간만 쓴다
    const time =
      state === 'waiting'
        ? failed
          ? '실행 안 함'
          : ''
        : state === 'skipped'
          ? '건너뜀'
          : state === 'failed'
            ? '실패'
            : start !== null && end !== null
              ? formatDuration(end - start)
              : ''
    return [{ stage, label, state, start, end, time }]
  })

  const metaOf = (stage: StageCode | undefined) => stages.find((item) => item.stage === stage)
  const active =
    rows.findLast((row) => row.state === 'failed') ??
    rows.findLast((row) => row.state === 'running') ??
    rows.findLast((row) => row.state !== 'waiting') ??
    rows[0]
  const base = { elapsed, rows }

  if (failed) {
    return {
      ...base,
      title: `${active?.label ?? '분석'}에서 분석이 멈췄어요`,
      description: run.failure ?? '',
      tone: 'failed',
    }
  }
  if (run.cancelling) {
    return {
      ...base,
      title: '분석을 취소하고 있어요',
      description: cancellingText(active),
      tone: 'normal',
    }
  }
  const title = (active && RUNNING_TITLE[active.stage]) ?? `${active?.label ?? 'SQL 확인'} 중`
  if (run.connection === 'reconnecting') {
    return {
      ...base,
      title,
      description: '연결이 끊겨 다시 연결하는 중입니다. 분석은 서버에서 계속됩니다.',
      tone: 'warn',
    }
  }
  // 실측을 건너뛰었으면 왜 그런지가 지금 단계 설명보다 중요하다
  const skipped = run.events.find(
    (event) => event.stage === 'PLAN_MEASURED' && event.status === 'SKIPPED',
  )
  return {
    ...base,
    title,
    description:
      (active?.stage === 'DIAGNOSIS' && skipped?.message) ||
      metaOf(active?.stage)?.description ||
      '',
    tone: 'normal',
  }
}
