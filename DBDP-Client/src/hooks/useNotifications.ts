import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { NotificationPage, NotificationView } from '@/api/notification'
import { getJson, postJson } from '@/api/request'

const NOTIFICATIONS_KEY = ['notifications'] as const

/** 한 번에 불러오는 알림 수. "이전 알림 더 보기"를 누를 때마다 이만큼 이어 붙인다 */
export const NOTIFICATION_PAGE_SIZE = 20

/** 안 읽은 수를 다시 묻는 간격. 백엔드 가이드(17절)가 권하는 30초 폴링이다 */
export const UNREAD_POLL_MS = 30_000

/**
 * 종 배지의 안 읽은 수. `unreadOnly=true&size=1`로 가볍게 묻고 30초마다 다시 묻는다.
 * 창이 안 보일 때는 묻지 않는다(TanStack Query 기본값).
 */
export function useUnreadNotificationCount(enabled: boolean) {
  return useQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'unread'],
    queryFn: () => getJson<NotificationPage>('/api/notifications?unreadOnly=true&size=1'),
    select: (page) => page.unreadCount,
    enabled,
    refetchInterval: UNREAD_POLL_MS,
  })
}

/**
 * 알림 목록(최신순). 팝업을 열 때만 부르고, 열 때마다 처음 페이지부터 새로 받는다.
 * 다음 페이지가 있는지는 `totalElements`로 판단한다.
 */
export function useNotificationList(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...NOTIFICATIONS_KEY, 'list'],
    queryFn: ({ pageParam }) =>
      getJson<NotificationPage>(
        `/api/notifications?page=${pageParam}&size=${NOTIFICATION_PAGE_SIZE}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      (last.page + 1) * last.size < last.totalElements ? last.page + 1 : undefined,
    enabled,
    staleTime: 0,
  })
}

/** 목록과 배지를 함께 새로 받는다 */
function useInvalidateNotifications() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY })
}

/** 한 건 읽음. 알림을 눌러 이동할 때 부른다 */
export function useReadNotification() {
  const invalidate = useInvalidateNotifications()
  return useMutation({
    mutationFn: (id: string) =>
      postJson<NotificationView>(`/api/notifications/${encodeURIComponent(id)}/read`, {}),
    onSettled: invalidate,
  })
}

/** 모두 읽음 */
export function useReadAllNotifications() {
  const invalidate = useInvalidateNotifications()
  return useMutation({
    mutationFn: () => postJson<{ updated: number }>('/api/notifications/read-all', {}),
    onSettled: invalidate,
  })
}
