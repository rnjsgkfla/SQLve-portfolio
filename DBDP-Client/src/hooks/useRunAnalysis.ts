import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { AnalysisCancelledError, cancelAnalysis, runAnalysis } from '@/api/analysis'
import type { StageConnection, StageEvent } from '@/api/analysisEvents'
import type { AnalysisRequest, AnalysisResult } from '@/api/types'

/** 분석 한 번의 진행 상태. 진행 패널이 그린다 */
export interface AnalysisRun {
  /** 실행을 누른 시각 (브라우저 시계, ms) */
  startedAt: number
  /** 접수된 분석. 접수 전이면 null */
  analysisId: string | null
  /** 지금까지 받은 단계 이벤트. 같은 이벤트는 한 번만 담는다 */
  events: StageEvent[]
  /** 서버 시계에 더하면 브라우저 시계가 되는 값 (ms). 이벤트를 받기 전이면 0 */
  clockSkewMs: number
  connection: StageConnection
  /** 취소를 요청하고 멈추기를 기다리는 중 */
  cancelling: boolean
  /** 접수된 뒤에 실패한 이유. 실패하지 않았으면 null */
  failure: string | null
  /** 실패한 시각 (브라우저 시계, ms) */
  endedAt: number | null
}

function newRun(): AnalysisRun {
  return {
    startedAt: Date.now(),
    analysisId: null,
    events: [],
    clockSkewMs: 0,
    connection: 'connecting',
    cancelling: false,
    failure: null,
    endedAt: null,
  }
}

const eventKey = (event: StageEvent) => `${event.seq}-${event.status}`

function addEvents(run: AnalysisRun, incoming: StageEvent[]): AnalysisRun {
  const known = new Set(run.events.map(eventKey))
  const fresh = incoming.filter((event) => !known.has(eventKey(event)))
  if (fresh.length === 0) return run
  // 이벤트는 일어난 뒤에야 도착하므로, 받은 시각과의 차이가 가장 작은 것이 시계 차이에 가장 가깝다
  const gaps = fresh
    .map((event) => Date.now() - Date.parse(event.at ?? ''))
    .filter((gap) => Number.isFinite(gap))
  const skews = run.events.length > 0 ? [run.clockSkewMs, ...gaps] : gaps
  return {
    ...run,
    events: [...run.events, ...fresh],
    clockSkewMs: skews.length > 0 ? Math.min(...skews) : run.clockSkewMs,
  }
}

interface StartHandlers {
  onSuccess: (result: AnalysisResult) => void
  /** 접수하지 못했다 (문법 오류, 요청 초과 …). 접수된 뒤의 실패는 `run.failure`로 온다 */
  onRejected: (error: Error) => void
  onCancelled: () => void
  onCancelFailed: (error: Error) => void
}

/**
 * SQL 분석을 실행하고 진행 상태를 알려 준다 (접수 → 진행 단계 → 결과).
 * 호출 순서와 응답 변환은 `src/api/analysis.ts`에 있다.
 *
 * 화면을 떠나면 기다리기를 그만둔다(서버의 분석은 계속된다).
 */
export function useRunAnalysis() {
  const [run, setRun] = useState<AnalysisRun | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const handlersRef = useRef<StartHandlers | null>(null)
  /** 접수 응답이 오기 전에 취소를 눌렀는지 */
  const cancelOnAcceptRef = useRef(false)
  const acceptedRef = useRef(false)

  useEffect(() => () => abortRef.current?.abort(), [])

  const update = (change: (current: AnalysisRun) => AnalysisRun) =>
    setRun((current) => (current ? change(current) : current))

  function sendCancel(analysisId: string) {
    cancelAnalysis(analysisId).catch((error: Error) => {
      update((current) => ({ ...current, cancelling: false }))
      handlersRef.current?.onCancelFailed(error)
    })
  }

  const mutation = useMutation({
    mutationFn: ({ request, signal }: { request: AnalysisRequest; signal: AbortSignal }) =>
      runAnalysis(request, {
        signal,
        onAccepted: (analysisId) => {
          acceptedRef.current = true
          update((current) => ({ ...current, analysisId }))
          if (cancelOnAcceptRef.current) sendCancel(analysisId)
        },
        onStages: (events) => update((current) => addEvents(current, events)),
        onConnection: (connection) => update((current) => ({ ...current, connection })),
      }),
  })

  function start(request: AnalysisRequest, handlers: StartHandlers) {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    handlersRef.current = handlers
    cancelOnAcceptRef.current = false
    acceptedRef.current = false
    setRun(newRun())
    mutation.mutate(
      { request, signal: controller.signal },
      {
        onSuccess: (result) => {
          setRun(null)
          handlers.onSuccess(result)
        },
        onError: (error) => {
          if (controller.signal.aborted) return
          if (error instanceof AnalysisCancelledError) {
            setRun(null)
            handlers.onCancelled()
            return
          }
          setRun((current) =>
            current?.analysisId
              ? { ...current, failure: error.message, cancelling: false, endedAt: Date.now() }
              : null,
          )
          // 접수된 뒤의 실패는 패널이 보여 준다
          if (!acceptedRef.current) handlers.onRejected(error)
        },
      },
    )
  }

  function cancel() {
    if (!run || run.cancelling) return
    update((current) => ({ ...current, cancelling: true }))
    if (run.analysisId) sendCancel(run.analysisId)
    else cancelOnAcceptRef.current = true
  }

  return {
    run,
    isPending: mutation.isPending,
    start,
    cancel,
    /** 실패한 진행 상태를 지운다 */
    dismiss: () => setRun(null),
  }
}
