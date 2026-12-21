import { api } from '@/api/client'
import type { components } from '@/api/schema'
import type { AnalysisRequest, AnalysisResult } from '@/api/types'

import {
  isTerminalEvent,
  type StageConnection,
  type StageEvent,
  watchStages,
} from './analysisEvents'
import {
  type AnalysisDetail,
  type PlanView,
  toAnalysisResult,
  withCandidatePlan,
} from './analysisAdapter'
import { analysisRef, type AnalysisSource } from './analysisSource'

type ErrorResponse = components['schemas']['ErrorResponse']

/**
 * 목 모드(MSW)에서만 분석 상세에 붙는 값. 백엔드가 아직 만들지 않는 개선 후보, 노드–SQL 연결까지
 * 담긴 미리 만든 결과라, 있으면 변환하지 않고 그대로 쓴다. 실제 백엔드 응답에는 없다.
 */
interface MockAnalysisDetail extends AnalysisDetail {
  mockResult?: AnalysisResult
}

export interface RunAnalysisOptions {
  /** 진행 이벤트가 이어지지 않았을 때 상태를 다시 확인하는 간격 (ms) */
  pollIntervalMs?: number
  /** 이 시간 안에 끝나지 않으면 실패로 본다 (ms) */
  timeoutMs?: number
  /** 화면을 떠나면 기다리기를 그만둔다. 서버의 분석은 계속된다 */
  signal?: AbortSignal
  /** 접수됨. 이 뒤로 취소할 수 있다 */
  onAccepted?: (analysisId: string) => void
  /** 단계가 바뀔 때마다. 같은 이벤트가 두 번 올 수 있다(SSE와 상태 조회) */
  onStages?: (events: StageEvent[]) => void
  onConnection?: (connection: StageConnection) => void
}

const DEFAULT_POLL_MS = 1000
/** 진행 이벤트가 이어져 있을 때의 간격. 중간 서버가 이벤트를 묶어 두어도 진행이 보이게 남겨 둔다 */
const POLL_MS_WHILE_OPEN = 5000
/**
 * 백엔드 실측 제한(5분)과 AI 진단 제한(5분)에 여유를 둔 값.
 * 오래 걸리는 분석은 사용자가 진행을 보면서 취소할 수 있으므로 먼저 포기하지 않는다.
 */
const DEFAULT_TIMEOUT_MS = 15 * 60_000

/** 사용자가 분석을 취소했다. 실패가 아니므로 오류로 보여 주지 않는다 */
export class AnalysisCancelledError extends Error {
  constructor() {
    super('분석을 취소했습니다.')
    this.name = 'AnalysisCancelledError'
  }
}

/**
 * 분석 접수(`POST /api/analyses`)를 서버가 거절했다. 화면이 오류 코드를 보고 어디에 알릴지 정한다
 * (예: 작성 의도 검증 실패는 의도 입력란 아래).
 */
export class AnalysisRejectedError extends Error {
  readonly code: string | null

  constructor(message: string, code: string | null) {
    super(message)
    this.name = 'AnalysisRejectedError'
    this.code = code
  }
}

/**
 * 작성 의도 검증 실패인지 (DBDP-Server#234). 서버는 어느 칸이 틀렸는지 따로 주지 않고
 * `VALIDATION_FAILED`와 "작성 의도를 입력하세요." 문장만 준다. 같은 코드를 `sql`/`sqlRef` 검증에도
 * 쓰므로 문장에 "의도"가 있는지로 가른다
 */
export function isIntentRejection(error: unknown): error is AnalysisRejectedError {
  return (
    error instanceof AnalysisRejectedError &&
    error.code === 'VALIDATION_FAILED' &&
    error.message.includes('의도')
  )
}

/** 백엔드 오류 응답에서 화면에 보여 줄 문장을 꺼낸다 */
function errorMessage(error: ErrorResponse | undefined, fallback: string) {
  if (error?.code === 'TOO_MANY_ANALYSES')
    return '분석 요청이 많습니다. 잠시 후 다시 시도해 주세요.'
  return error?.message || fallback
}

/** 정해진 시간이나 `wake`까지 기다린다. 끝났다는 이벤트가 오면 다음 조회를 앞당기는 데 쓴다 */
function createWaiter() {
  let wake: () => void = () => {}
  return {
    wait: (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms)
        wake = () => {
          clearTimeout(timer)
          resolve()
        }
      }),
    wake: () => wake(),
  }
}

/**
 * 상태 조회가 이 횟수만큼 잇달아 실패하면 그때 분석을 실패로 본다 (1초 간격이면 약 30초).
 * 조회하는 몇 분 사이 게이트웨이 오류(502, 504)나 네트워크 끊김이 나도 서버에서는 분석이 정상
 * 진행 중일 수 있다. 그동안 화면은 다시 연결하는 중이라고 알린다.
 */
const MAX_CONSECUTIVE_POLL_ERRORS = 30

/** 상세를 한 번 조회한다. 다시 조회해 볼 만한 실패(네트워크, 5xx)면 null, 그 밖의 실패는 던진다 */
async function fetchDetail(analysisId: string) {
  let result
  try {
    result = await api.GET('/api/analyses/{analysisId}', { params: { path: { analysisId } } })
  } catch {
    return null
  }
  if (result.data) return result.data as MockAnalysisDetail
  if (result.response.status >= 500) return null
  throw new Error(errorMessage(result.error, '분석 결과를 불러오지 못했습니다.'))
}

/**
 * 분석이 끝날 때까지 기다린다.
 *
 * 진행 단계는 SSE로 바로 받고, **끝났는지는 언제나 상세 조회로 확인한다.** 이벤트만 믿으면 연결이
 * 막힌 환경에서 끝난 줄 모르고, 취소와 실패도 구분할 수 없다(둘 다 FAILED 이벤트로 온다).
 */
async function waitForAnalysis(
  analysisId: string,
  {
    pollIntervalMs = DEFAULT_POLL_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    ...options
  }: RunAnalysisOptions,
) {
  const { signal, onStages, onConnection } = options
  const waiter = createWaiter()
  // 콜백에서 바뀌는 값이라 형을 좁히지 않게 적는다
  let connection = 'connecting' as StageConnection
  let ended = false
  const stopWatching = watchStages(analysisId, {
    onStage: (event) => {
      onStages?.([event])
      if (!isTerminalEvent(event)) return
      ended = true
      waiter.wake()
    },
    onConnection: (next) => {
      connection = next
      // 끝난 뒤 닫히는 것은 장애가 아니다
      if (ended) return
      onConnection?.(next)
      // 끊긴 사이에 끝났을 수 있으니 다음 조회를 기다리지 않고 확인한다
      if (next === 'reconnecting' || next === 'closed') waiter.wake()
    },
  })
  signal?.addEventListener('abort', waiter.wake)

  const deadline = Date.now() + timeoutMs
  let consecutiveErrors = 0
  try {
    for (;;) {
      signal?.throwIfAborted()
      const data = await fetchDetail(analysisId)
      signal?.throwIfAborted()
      if (data === null) {
        consecutiveErrors += 1
        onConnection?.('reconnecting')
        if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
          throw new Error('분석 결과를 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.')
        }
      } else {
        if (consecutiveErrors > 0) onConnection?.(connection)
        consecutiveErrors = 0
        if (data.stages?.length) onStages?.(data.stages)
        if (data.status === 'CANCELLED') throw new AnalysisCancelledError()
        if (data.status === 'FAILED') {
          throw new Error(data.errorMessage || '분석 중 오류가 났습니다.')
        }
        if (data.status === 'DONE') return data
      }
      if (Date.now() >= deadline) throw new Error('분석이 제한 시간 안에 끝나지 않았습니다.')
      await waiter.wait(
        connection === 'open' && !ended && data !== null ? POLL_MS_WHILE_OPEN : pollIntervalMs,
      )
    }
  } finally {
    stopWatching()
    signal?.removeEventListener('abort', waiter.wake)
  }
}

/**
 * 진행 중인 분석을 취소한다. 서버는 다음 단계로 넘어갈 때나 AI 응답을 기다리는 중에 멈추므로,
 * 바로 끝나지 않는다. 이미 끝났으면(409) 결과가 곧 오므로 조용히 넘어간다.
 */
export async function cancelAnalysis(analysisId: string) {
  const { error, response } = await api.POST('/api/analyses/{analysisId}/cancel', {
    params: { path: { analysisId } },
  })
  if (response.ok || response.status === 409) return
  throw new Error(errorMessage(error as ErrorResponse, '분석을 취소하지 못했습니다.'))
}

/**
 * 실행계획을 가져온다. 실측을 건너뛰었으면(시간 초과, 운영 DB) 404라 예상 계획으로 대신한다.
 * 계획을 못 가져와도 판정과 요약은 보여 줄 수 있으니 실패하면 null을 돌려준다.
 */
export async function fetchAnalysisPlan(analysisId: string): Promise<PlanView | null> {
  for (const kind of ['measured', 'estimated']) {
    const { data, response } = await api.GET('/api/analyses/{analysisId}/plan', {
      params: { path: { analysisId }, query: { kind } },
    })
    if (data) return data
    if (response.status !== 404) return null
  }
  return null
}

/**
 * 후보 하나의 실측 실행계획을 가져온다 (`kind=candidate_measured&candidateId=`).
 * 백엔드는 다른 후보 계획으로 대신하지 않고 없으면 404라, 못 가져오면 null을 돌려준다.
 */
export async function fetchCandidatePlan(
  analysisId: string,
  candidateId: string,
): Promise<PlanView | null> {
  try {
    const { data } = await api.GET('/api/analyses/{analysisId}/plan', {
      params: { path: { analysisId }, query: { kind: 'candidate_measured', candidateId } },
    })
    return data ?? null
  } catch {
    return null
  }
}

/** `planAvailable`인 후보만 실측 계획을 받아 붙인다. 하나가 실패해도 나머지 후보는 그대로 보여 준다 */
async function attachCandidatePlans(analysisId: string, result: AnalysisResult) {
  const candidates = await Promise.all(
    result.candidates.map(async (candidate) =>
      candidate.planAvailable && candidate.candidateId
        ? withCandidatePlan(candidate, await fetchCandidatePlan(analysisId, candidate.candidateId))
        : candidate,
    ),
  )
  return { ...result, candidates }
}

/**
 * 이미 한 분석을 다시 하려고 SQL 입력 화면에 채울 값을 가져온다.
 *
 * 내가 직접 쓴 SQL이면 고칠 수 있게 원문을, 상수를 가린 분석(참조로 만들었거나 다른 사람의 분석)이면
 * 가린 문장과 참조를 준다. 조회하지 못하면 원문인지 알 수 없으므로 참조를 쓴다.
 *
 * `databaseId`는 조회하지 못했으면 undefined, 분석에 연결이 없으면(지워졌거나 기본 대상 DB) null이다.
 * 연결이 없는 분석의 참조는 서버가 늘 거절한다. 지워진 연결의 쿼리가 다른 DB에서 돌지 않게 하려는 것이다.
 */
export async function fetchAnalysisSource(
  analysisId: string,
  fallbackSql: string,
): Promise<AnalysisSource & { databaseId: string | null | undefined }> {
  const detail = await fetchDetail(analysisId).catch(() => null)
  return {
    sql: detail?.sql ?? fallbackSql,
    sqlRef: detail?.sql && !detail.sqlMasked ? null : analysisRef(analysisId),
    databaseId: detail ? (detail.connectionId ?? null) : undefined,
  }
}

/**
 * SQL 분석을 실행하고 결과 화면에 쓸 값을 돌려준다 (백엔드 `docs/frontend-api-guide.md`의 호출 순서).
 *
 * 1. `POST /api/analyses`로 접수한다. 문법 오류, SELECT가 아닌 SQL은 여기서 바로 400이 온다
 * 2. 진행 단계를 SSE(`/events`)로 받으면서 `GET /api/analyses/{id}`로 끝났는지 확인한다
 * 3. `GET /api/analyses/{id}/plan`으로 실행계획을 받아 화면 형식으로 바꾼다
 * 4. `planAvailable`인 후보는 `kind=candidate_measured&candidateId=`로 후보 계획을 받아 붙인다
 *
 * 사용자가 취소했으면 `AnalysisCancelledError`를 던진다.
 */
export async function runAnalysis(
  request: AnalysisRequest,
  options: RunAnalysisOptions = {},
): Promise<AnalysisResult> {
  // 고른 DB로 분석한다. 비우면 백엔드가 서버 설정의 기본 대상 DB를 쓰므로, 고른 것과
  // 다른 DB를 분석하게 된다
  const created = await api.POST('/api/analyses', {
    body: {
      // 원문과 참조는 하나만 보낸다. 참조가 있으면 `sql`은 상수를 가린 문장이라 보내면 안 된다
      ...(request.sqlRef ? { sqlRef: request.sqlRef } : { sql: request.sql }),
      connectionId: request.databaseId ?? undefined,
      // 쿼리 이름은 보고서 제목(200자 이내), 의도는 개선 방향으로 보낸다(DBDP-Server#163). 비우면 보내지 않는다
      // 이모지가 경계에서 반으로 잘리지 않도록 UTF-16 단위가 아니라 글자(코드 포인트) 단위로 자른다
      title: Array.from(request.queryName.trim()).slice(0, 200).join('') || undefined,
      intent: request.intent?.trim() || undefined,
    },
  })
  const analysisId = created.data?.analysisId
  if (!analysisId) {
    throw new AnalysisRejectedError(
      errorMessage(created.error, `분석을 실행하지 못했습니다 (${created.response.status})`),
      created.error?.code ?? null,
    )
  }

  options.signal?.throwIfAborted()
  options.onAccepted?.(analysisId)

  const detail = await waitForAnalysis(analysisId, options)
  if (detail.mockResult) {
    return {
      ...detail.mockResult,
      // 쿼리 이름은 사용자가 입력한 값을 쓴다. 비워 두면 목 데이터의 이름을 그대로 둔다
      queryName: request.queryName || detail.mockResult.queryName,
      databaseId: request.databaseId ?? detail.connectionId ?? null,
    }
  }

  // 정상 판정이어도 받는다. 최대 추정 오차를 노드의 실제/예상 행 수로 계산하기 때문이다
  const planView = await fetchAnalysisPlan(analysisId)
  return attachCandidatePlans(analysisId, toAnalysisResult(detail, planView, request))
}
