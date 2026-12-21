import { notifyUnauthorized } from './session'

/**
 * 네트워크 오류(인터넷 끊김, 서버 꺼짐) 문구. 브라우저가 던지는 영어(`Failed to fetch`)
 * 대신 화면에 그대로 보여 줄 수 있게 한다. 타입 클라이언트(src/api/client.ts)도 이 문구를 쓴다.
 */
export const NETWORK_ERROR_MESSAGE = '서버에 연결하지 못했습니다. 네트워크 연결을 확인해 주세요.'

/**
 * fetch를 부르고, 네트워크 오류는 `NETWORK_ERROR_MESSAGE`로 바꿔 던진다.
 * 세션이 끊기면(401) 타입 클라이언트와 똑같이 알린다(`src/api/session.ts`).
 */
async function request(path: string, init?: RequestInit) {
  let response: Response
  try {
    // 테스트 환경의 Node fetch는 상대 경로를 해석하지 못해 origin을 붙인다
    response = await globalThis.fetch(new URL(path, globalThis.location.origin), {
      // 로그인 세션 쿠키를 요청에 같이 실어 보낸다 (src/api/client.ts와 동일)
      credentials: 'include',
      ...init,
    })
  } catch {
    throw new Error(NETWORK_ERROR_MESSAGE)
  }
  if (response.status === 401) notifyUnauthorized(path)
  return response
}

/**
 * OpenAPI 스펙에 아직 없는 API(MSW 목 응답만 있는 API)를 부를 때 쓴다.
 * 스펙에 추가되면 `api` 클라이언트(src/api/client.ts)로 바꾸고 이 함수 호출을 지운다.
 */
export async function getJson<T>(path: string): Promise<T> {
  const response = await request(path)
  if (!response.ok) {
    // postJson과 같이, 백엔드가 준 문장(ErrorResponse.message)이 있으면 그대로 보여 준다
    const error = (await response.json().catch(() => null)) as { message?: string } | null
    throw new Error(error?.message ?? `${path} 요청 실패 (${response.status})`)
  }
  return (await response.json()) as T
}

/**
 * JSON 본문으로 POST한다. `getJson`과 같은 임시 함수다.
 * 실패하면 응답의 ErrorResponse.message를 담아 던져서, 화면에 그대로 보여 줄 수 있게 한다.
 */
export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { message?: string } | null
    throw new Error(error?.message ?? `${path} 요청 실패 (${response.status})`)
  }
  return (await response.json()) as T
}

/**
 * 404가 **"보여 줄 값이 없다"**는 뜻인지, 다른 이유로 난 것인지 가른다.
 *
 * 같은 404가 두 가지를 뜻한다. 연결을 못 찾은 404(`CONNECTION_NOT_FOUND`)까지 "수집 전"으로
 * 보여 주면 **잘못된 DB를 고른 것을 에이전트가 아직 안 모은 것처럼** 설명하게 된다.
 * 그래서 백엔드가 주는 코드까지 확인한다.
 *
 * | 응답 | 뜻 |
 * | --- | --- |
 * | 404 + 약속한 코드 | 값이 없다 → `null` |
 * | 404 + 그 밖(`CONNECTION_NOT_FOUND` 등) | 다른 이유 → 오류 |
 *
 * 본문이 `ErrorResponse`가 아니면(빈 응답, HTML 오류 페이지) 코드가 없는 것으로 보고 오류로 둔다.
 */
export function isEmptyResult(response: Response, error: unknown, emptyCode: string) {
  if (response.status !== 404) return false
  return (error as { code?: string } | undefined)?.code === emptyCode
}

/** 본문이 없는 204 변경 API. 생성 스펙에 아직 없는 membership API에도 사용한다. */
export async function requestEmpty(path: string, method: 'PUT' | 'DELETE') {
  const response = await request(path, { method })
  if (response.ok) return
  const error = (await response.json().catch(() => null)) as {
    code?: string
    message?: string
  } | null
  const messages: Record<string, string> = {
    SERVICE_NOT_FOUND: '서비스를 찾을 수 없습니다. 목록을 새로 확인해 주세요.',
    CONNECTION_IN_SERVICE_PAIR:
      '스테이징과 운영이 한 쌍인 연결은 하나만 삭제할 수 없어요. 접속 정보 수정을 사용해 주세요.',
  }
  throw new Error(
    messages[error?.code ?? ''] ??
      error?.message ??
      `요청을 처리하지 못했습니다 (${response.status})`,
  )
}
