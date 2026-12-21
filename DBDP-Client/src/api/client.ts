import createClient from 'openapi-fetch'

import { NETWORK_ERROR_MESSAGE } from './request'
import type { paths } from './schema'
import { notifyUnauthorized } from './session'

/**
 * 백엔드 API 클라이언트.
 * 경로·요청·응답 타입은 src/api/schema.d.ts(OpenAPI에서 자동 생성)를 따른다.
 *
 * - baseUrl: 개발 중에는 Vite proxy가 /api를 백엔드로 전달하므로 현재 출처(origin)를 쓴다.
 *   (상대 경로는 테스트 환경의 Node fetch가 해석하지 못해 origin을 명시)
 * - fetch: 호출 시점의 globalThis.fetch를 쓰도록 감싼다.
 *   MSW 등이 나중에 fetch를 교체해도 반영되게 하기 위함.
 *   네트워크 오류는 브라우저 영어 문구(Failed to fetch) 대신 화면에 그대로 보여 줄 수 있는
 *   한국어 문구로 바꿔 던진다(`getJson`·`postJson`과 같은 문구).
 * - credentials: 로그인 세션 쿠키를 모든 요청에 같이 실어 보낸다.
 *   배포에서 프론트와 백엔드 출처(origin)가 다르면 기본값(same-origin)으로는 쿠키가 빠진다.
 */
export const api = createClient<paths>({
  baseUrl: globalThis.location.origin,
  credentials: 'include',
  fetch: async (request) => {
    try {
      return await globalThis.fetch(request)
    } catch {
      throw new Error(NETWORK_ERROR_MESSAGE)
    }
  },
})

/**
 * 세션이 끊기면(401) 알린다. `RequireAuth`가 받아 로그인 화면으로 보낸다(`src/api/session.ts`).
 * 응답은 그대로 흘려보내므로, 각 훅의 오류 처리는 지금과 똑같이 동작한다.
 */
api.use({
  onResponse({ request, response }) {
    if (response.status === 401) notifyUnauthorized(request.url)
  },
})
