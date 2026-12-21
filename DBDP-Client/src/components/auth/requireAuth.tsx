import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'

import { onUnauthorized } from '@/api/session'
import { Button } from '@/components/ui/button'
import { ROUTES } from '@/constants/routes'
import { CURRENT_USER_QUERY_KEY, useCurrentUser } from '@/hooks/useCurrentUser'

/**
 * 로그인해야 볼 수 있는 화면을 감싸는 라우트.
 *
 * 인증이 세션 쿠키 방식이라 프론트는 로그인 상태를 들고 있지 않다. 그래서 화면에 들어올
 * 때마다 `GET /api/auth/me`로 서버에 묻는다. 답은 셋이고 각각 다르게 다룬다.
 *
 * | 답 | 뜻 | 화면 |
 * | --- | --- | --- |
 * | 사용자 | 로그인함 | 감싼 화면 |
 * | `null` (401) | 로그인하지 않음 | 로그인으로 보냄 |
 * | 오류 (5xx·네트워크) | **모름** | 다시 시도 |
 *
 * **오류를 비로그인과 같이 다루면 안 된다.** 백엔드를 재배포하는 동안 새로고침해서 503이 오면,
 * 세션이 멀쩡한데도 로그인 화면으로 튕기고 보던 화면을 잃는다.
 *
 * 묻는 동안은 빈 화면을 둔다. 로그인 여부가 정해지기 전에 그리면, 사용자 정보가 필요한
 * 화면이 한 번 깜빡인 뒤 로그인으로 튕긴다. 배경은 이어서 열릴 로그인 화면과 같은 색으로
 * 둬서, 로그인으로 보낼 때 색이 바뀌지 않게 한다.
 */
export function RequireAuth() {
  const queryClient = useQueryClient()
  const location = useLocation()
  const { data: user, isPending, isError, error, refetch, isFetching } = useCurrentUser()

  /**
   * 보는 중에 세션이 끊기면(어느 API든 401) 사용자 캐시를 비운다. 그러면 바로 아래에서
   * `user`가 null이 되어 로그인 화면으로 보내진다. 보호 화면에 있을 때만 받으므로
   * (이 컴포넌트가 떠 있는 동안만 등록) 로그인 화면에서 되돌림이 반복되지 않는다.
   */
  useEffect(
    () => onUnauthorized(() => queryClient.setQueryData(CURRENT_USER_QUERY_KEY, null)),
    [queryClient],
  )

  if (isPending) return <div className="min-h-svh bg-result-canvas" aria-busy />

  if (isError) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-4 bg-result-canvas px-6">
        <p role="alert" className="text-center text-[15px] text-ink">
          {error.message}
        </p>
        <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? '다시 시도 중' : '다시 시도'}
        </Button>
      </div>
    )
  }

  // 로그인 뒤 보던 주소로 돌아가도록 지금 주소를 남긴다 (`useLogin`이 받아 쓴다)
  if (!user) return <Navigate to={ROUTES.LOGIN} replace state={{ from: location }} />
  return <Outlet />
}
