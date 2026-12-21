import { requestEmpty } from '@/api/request'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { toConnectionRequest } from '@/api/connectionAdapter'
import type {
  ConnectionInput,
  ConnectionResponse,
  ServiceCreateRequest,
  ServiceSummary,
  ConnectionTestResult,
  ErrorResponse,
} from '@/api/types'

import { SERVICES_QUERY_KEY } from './useDatabases'

/**
 * 등록 실패 코드 → 화면 문구.
 *
 * 백엔드가 주는 `message`를 그대로 쓰는 게 기본이지만, 이 셋은 화면에서 무엇을 고쳐야 하는지
 * 알려 줘야 해서 문구를 따로 둔다. 모르는 코드는 백엔드 문장을 그대로 보여 준다.
 */
const CREATE_ERRORS: Record<string, string> = {
  CONNECTION_NAME_DUPLICATE: '같은 이름의 연결이 이미 있습니다. 다른 이름을 써 주세요.',
  SERVICE_NAME_DUPLICATE: '같은 이름의 서비스가 이미 있습니다. 다른 이름을 써 주세요.',
  INVALID_PARAMETER: '비밀번호를 입력해 주세요.',
  MASTER_KEY_MISSING:
    '서버에 비밀번호 암호화 키가 설정되지 않아 저장할 수 없습니다. 백엔드 담당자에게 알려 주세요.',
}

/**
 * POST /api/connections/test: 저장하지 않고 입력값으로 바로 접속을 시도한다.
 *
 * **실패해도 HTTP 200**이고 `success: false`와 `errorCode`로 구분한다(AUTH_FAILED,
 * DATABASE_NOT_FOUND, HOST_UNREACHABLE, TIMEOUT, SSL_FAILED, CONNECTION_FAILED).
 * 그래서 접속 실패는 오류로 던지지 않고 결과를 그대로 돌려주고, 화면이
 * `ConnectionTestResult` 패널로 보여 준다. 던지는 건 요청 자체가 실패했을 때뿐이다.
 *
 * 요청값에 비밀번호가 있어 캐시에 남기지 않는다 (아래 `useCreateConnection` 주석 참고).
 */
export function useTestConnection() {
  return useMutation({
    mutationFn: async (input: ConnectionInput): Promise<ConnectionTestResult> => {
      // 접속 실패도 200이라 스펙에 오류 응답이 없다(생성 타입의 `error`가 never).
      // 그래도 입력값 검증(400)은 실제로 나므로, 본문의 message를 꺼내 보여 준다
      const result = await api.POST('/api/connections/test', {
        body: toConnectionRequest(input),
      })
      if (result.data) return result.data
      const failure = result.error as ErrorResponse | undefined
      throw new Error(
        failure?.message || `연결 테스트를 하지 못했습니다 (${result.response.status})`,
      )
    },
    gcTime: 0,
  })
}

/**
 * POST /api/connections/{id}/test: 저장된 연결로 다시 접속해 보고,
 * 결과를 연결의 `status`·`serverVersion`·`lastTestedAt`에 기록한다.
 *
 * 등록 직후에 한 번 부르고(`useCreateConnection`), 그 뒤에는 카드의 `다시 테스트`
 * 버튼에서 부른다. 등록 전 접속 테스트는 저장하지 않는 테스트라 연결 행에 남지 않아서,
 * 이걸 부르지 않으면 방금 만든 연결이 계속 `UNKNOWN`(`연결 확인 필요`)으로 보이고
 * 엔진 버전도 비어 있다.
 */
async function testSaved(connectionId: string) {
  const result = await api.POST('/api/connections/{id}/test', {
    params: { path: { id: connectionId } },
  })
  if (result.data) return result.data
  const failure = result.error as ErrorResponse | undefined
  throw new Error(failure?.message || `연결을 테스트하지 못했습니다 (${result.response.status})`)
}

/**
 * 저장된 연결을 다시 테스트한다. 카드의 `다시 테스트` 버튼이 쓴다.
 *
 * 접속에 실패하면 서버가 연결을 `FAILED`로 기록해 카드를 고를 수 없게 된다. 그 상태를
 * 되살리는 길이 이 버튼뿐이라, 테스트가 끝나면 성공·실패와 관계없이 목록을 다시 불러온다.
 */
export function useRetestConnection() {
  const queryClient = useQueryClient()
  return useMutation({
    /**
     * 서비스의 연결을 모두 다시 테스트한다(스테이징·운영). 하나라도 실패하면 그 이유를 던진다.
     * 한쪽이 실패해도 다른 쪽 결과는 서버에 기록되도록 끝까지 기다린다.
     */
    mutationFn: async (connectionIds: string[]) => {
      const results = await Promise.allSettled(connectionIds.map(testSaved))
      const failure = results.find((result) => result.status === 'rejected')
      if (failure) throw failure.reason
      return results
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: SERVICES_QUERY_KEY }),
  })
}

/**
 * POST /api/connections: 연결을 등록한다(201 `ConnectionResponse`).
 * 등록한 연결로 접속 테스트를 한 번 더 걸어 상태를 기록한 뒤, 서비스 목록을 다시 불러온다.
 *
 * `useMutation`은 보낸 값(비밀번호 포함)을 MutationCache에 `gcTime`만큼 들고 있다. 기본값 5분
 * 동안 메모리와 React Query Devtools에 남으므로 `gcTime: 0`으로 둔다. 화면이 떠 있는 동안은
 * observer가 붙어 있어 지워지지 않고, `reset()`(다이얼로그를 닫을 때)이나 언마운트 직후 지워진다.
 */
export function useCreateConnection() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: ConnectionInput): Promise<ConnectionResponse> => {
      const { data, error, response } = await api.POST('/api/connections', {
        body: toConnectionRequest(input),
      })
      if (!data) {
        const code = error?.code ?? ''
        throw new Error(
          CREATE_ERRORS[code] ||
            error?.message ||
            `연결을 저장하지 못했습니다 (${response.status})`,
        )
      }
      return data
    },
    // 상태를 기록한 뒤에 목록을 다시 불러와야, 새 카드가 처음부터 `연결됨`으로 보인다.
    // 테스트가 실패해도 등록은 되돌리지 않는다. 연결은 이미 저장됐고, 카드의
    // `다시 테스트` 버튼으로 되살릴 수 있다
    onSuccess: async (connection) => {
      if (connection.id) await testSaved(connection.id).catch(() => null)
      await queryClient.invalidateQueries({ queryKey: SERVICES_QUERY_KEY })
    },
    gcTime: 0,
  })
}

/**
 * POST /api/services: 서비스 하나를 스테이징·운영 연결 한 쌍으로 등록한다(201, 카드 하나).
 *
 * 서버가 두 연결을 모두 접속 테스트하고 둘 다 성공해야 한 트랜잭션으로 저장한다. 실패하면
 * 아무것도 저장하지 않으므로(422 `SERVICE_CONNECTION_TEST_FAILED`, message에 어느 쪽인지),
 * 화면은 그대로 다시 누르면 된다. 연결 이름은 서버가 `이름 (스테이징)`·`이름 (운영)`으로 만든다.
 *
 * 요청값에 비밀번호가 있어 `gcTime: 0`으로 캐시에 남기지 않는다 (위 `useCreateConnection` 참고).
 */
export function useCreateService() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: ServiceCreateRequest): Promise<ServiceSummary> => {
      const { data, error, response } = await api.POST('/api/services', { body })
      if (!data) {
        const failure = error as ErrorResponse | undefined
        const code = failure?.code ?? ''
        throw new Error(
          CREATE_ERRORS[code] ||
            failure?.message ||
            `서비스를 저장하지 못했습니다 (${response.status})`,
        )
      }
      return data
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SERVICES_QUERY_KEY }),
    gcTime: 0,
  })
}

/** 이름이 중복된 오류인지. 이름 칸 옆에 문구를 띄울 때 쓴다 */
export function isNameDuplicateError(error: Error | null) {
  return (
    error?.message === CREATE_ERRORS.CONNECTION_NAME_DUPLICATE ||
    error?.message === CREATE_ERRORS.SERVICE_NAME_DUPLICATE
  )
}

/** 내 목록에서 서비스를 빼거나 단일 연결을 삭제한 뒤 목록과 counts를 다시 조회한다. */
export function useServiceAction() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ resource, id }: { resource: 'services' | 'connections'; id: string }) => {
      await requestEmpty(`/api/${resource}/${encodeURIComponent(id)}`, 'DELETE')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SERVICES_QUERY_KEY }),
  })
}
