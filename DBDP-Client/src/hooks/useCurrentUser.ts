import { useQuery } from '@tanstack/react-query'

import { toCurrentUser } from '@/api/authAdapter'
import { api } from '@/api/client'
import type { CurrentUser } from '@/api/types'

/** 로그인 사용자 쿼리 키. 로그인 성공 뒤 캐시를 채울 때도 쓴다(`useLogin`) */
export const CURRENT_USER_QUERY_KEY = ['currentUser'] as const

/**
 * GET /api/auth/me: 로그인한 사용자 정보.
 *
 * 인증은 세션 쿠키(`SESSION`) 방식이라 프론트가 로그인 상태를 따로 들고 있지 않다.
 * "지금 로그인했는지"는 이 API로만 알 수 있어서, 로그인하지 않은 상태(401)는
 * 오류가 아니라 `null`로 돌려준다. 주소로 바로 들어온 화면은 이 값을 보고
 * 로그인으로 보낸다(`RequireAuth`).
 *
 * 401이면 다시 물어도 같은 답이라 재시도하지 않는다.
 */
export function useCurrentUser() {
  return useQuery({
    queryKey: CURRENT_USER_QUERY_KEY,
    queryFn: async (): Promise<CurrentUser | null> => {
      const { data, response } = await api.GET('/api/auth/me')
      if (response.status === 401) return null
      if (!data) throw new Error(`사용자 정보를 불러오지 못했습니다 (${response.status})`)
      return toCurrentUser(data)
    },
    staleTime: Infinity,
    retry: false,
  })
}
