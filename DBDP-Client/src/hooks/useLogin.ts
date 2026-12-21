import { useMutation, useQueryClient } from '@tanstack/react-query'

import { toCurrentUser } from '@/api/authAdapter'
import { api } from '@/api/client'
import type { CurrentUser, ErrorResponse, LoginFormValues } from '@/api/types'
import { resetUserScopedStores } from '@/stores/resetStores'

import { CURRENT_USER_QUERY_KEY } from './useCurrentUser'

/**
 * POST /api/auth/login: 사번과 비밀번호로 로그인한다.
 *
 * 성공하면 백엔드가 세션 쿠키(`SESSION`)를 내려 주고, 이후 요청은 그 쿠키로 인증한다.
 * 쿠키가 실리도록 API 클라이언트가 `credentials: 'include'`로 보낸다(src/api/client.ts).
 * 응답이 사용자 정보라 그대로 캐시에 넣어, 헤더가 `/api/auth/me`를 다시 부르지 않게 한다.
 *
 * 세션 수명은 서버 설정을 따른다. `로그인 상태 유지`는 백엔드가 받는 필드가 없어 눌러도 아무
 * 일도 하지 않았기에 로그인 폼에서 뺐다(#237). 지원하기로 하면 폼과 요청 본문에 함께 더한다.
 */
export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ employeeNo, password }: LoginFormValues): Promise<CurrentUser> => {
      const { data, error, response } = await api.POST('/api/auth/login', {
        body: { employeeNo, password },
      })
      if (data) return toCurrentUser(data)
      // 스펙에 400·401 응답 본문이 MeResponse로 적혀 있지만 실제로는 ErrorResponse가 온다.
      // (예: 401 INVALID_CREDENTIALS) 스펙이 고쳐지면 이 형 변환을 지운다
      const failure = error as ErrorResponse | undefined
      throw new Error(failure?.message || `로그인하지 못했습니다 (${response.status})`)
    },
    onSuccess: (user) => {
      // 이전 사용자의 쿼리 캐시와 store를 먼저 비운다. 세션이 끊겨 로그인 화면으로 돌아온 뒤
      // 다른 계정으로 들어오면, 지우지 않는 한 앞사람의 SQL과 분석 결과가 그대로 보인다
      queryClient.clear()
      resetUserScopedStores()
      queryClient.setQueryData(CURRENT_USER_QUERY_KEY, user)
    },
  })
}
