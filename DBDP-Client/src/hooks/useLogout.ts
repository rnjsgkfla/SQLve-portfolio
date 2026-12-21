import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'

import { api } from '@/api/client'
import { ROUTES } from '@/constants/routes'
import { resetUserScopedStores } from '@/stores/resetStores'

/**
 * POST /api/auth/logout: 서버의 세션을 지운다(204, 본문 없음).
 *
 * 요청이 실패해도 화면에서는 로그아웃한다. 캐시와 store에 남은 사용자·DB·SQL 정보를 비우고
 * 로그인 화면으로 보내며, 뒤로 가기로 돌아오지 않도록 히스토리를 바꿔 치운다(replace).
 */
export function useLogout() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: async (): Promise<void> => {
      await api.POST('/api/auth/logout')
    },
    onSettled: () => {
      queryClient.clear()
      resetUserScopedStores()
      void navigate(ROUTES.LOGIN, { replace: true })
    },
  })
}
