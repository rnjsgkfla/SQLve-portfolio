import type { components } from '@/api/schema'

export type StageEvent = components['schemas']['StageEvent']
export type StageCode = NonNullable<StageEvent['stage']>

/**
 * 진행 이벤트 연결 상태.
 * - `connecting`: 아직 이어지지 않음
 * - `open`: 이어져 있음
 * - `reconnecting`: 끊겨서 브라우저가 다시 잇는 중
 * - `closed`: 이을 수 없음(오류 응답, 브라우저 미지원). 상태 조회만으로 진행을 본다
 */
export type StageConnection = 'connecting' | 'open' | 'reconnecting' | 'closed'

interface WatchHandlers {
  onStage: (event: StageEvent) => void
  onConnection: (connection: StageConnection) => void
}

/** 분석이 끝났음을 뜻하는 이벤트인지 (실패·취소는 FAILED, 정상은 마지막 단계의 DONE) */
export function isTerminalEvent(event: StageEvent) {
  return event.status === 'FAILED' || (event.stage === 'DONE' && event.status === 'DONE')
}

/**
 * `GET /api/analyses/{id}/events`(SSE)를 구독한다. 돌려준 함수를 부르면 끊는다.
 *
 * 처음 이으면 지난 단계부터 순서대로 오고, 끊기면 브라우저가 `Last-Event-ID`를 실어 알아서 다시
 * 잇는다. 끝났다는 이벤트를 받으면 바로 닫는다. 닫지 않으면 서버가 연결을 끊은 것을 브라우저가
 * 장애로 보고 계속 다시 잇는다.
 */
export function watchStages(analysisId: string, { onStage, onConnection }: WatchHandlers) {
  if (typeof EventSource === 'undefined') {
    onConnection('closed')
    return () => {}
  }

  const source = new EventSource(`/api/analyses/${encodeURIComponent(analysisId)}/events`, {
    // 로그인 세션 쿠키를 같이 보낸다 (src/api/client.ts와 같음)
    withCredentials: true,
  })
  source.addEventListener('open', () => onConnection('open'))
  source.addEventListener('error', () =>
    onConnection(source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting'),
  )
  source.addEventListener('stage', (message) => {
    let event: StageEvent
    try {
      event = JSON.parse((message as MessageEvent<string>).data) as StageEvent
    } catch {
      // 한 건을 못 읽어도 상태 조회로 따라잡으므로 진행을 멈추지 않는다
      return
    }
    if (isTerminalEvent(event)) source.close()
    onStage(event)
  })
  return () => source.close()
}
