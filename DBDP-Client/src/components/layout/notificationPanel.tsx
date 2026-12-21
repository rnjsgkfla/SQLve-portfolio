import { useNavigate } from 'react-router'

import type { NotificationView } from '@/api/notification'
import {
  useNotificationList,
  useReadAllNotifications,
  useReadNotification,
} from '@/hooks/useNotifications'
import { cn } from '@/lib/utils'

import {
  formatNotificationTime,
  groupOf,
  type NotificationGroup,
  type NotificationTone,
  toNotificationLine,
} from './notificationText'

const TONE_CLASS: Record<NotificationTone, string> = {
  good: 'text-state-good-text',
  bad: 'text-state-bad',
  warn: 'text-state-warn',
  muted: 'text-ink-secondary',
}

function NotificationItem({
  view,
  now,
  onOpen,
}: {
  view: NotificationView
  now: Date
  onOpen: (view: NotificationView, href: string | null) => void
}) {
  const line = toNotificationLine(view)
  const unread = !view.read
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(view, line.href)}
        className={cn(
          'flex w-full gap-2.5 border-b border-[#eef2f6] py-3 pr-4 pl-3.5 text-left outline-none hover:bg-surface-selected/60 focus-visible:bg-surface-selected',
          unread && 'bg-brand-surface',
        )}
      >
        <span aria-hidden className="flex h-[19px] w-1.5 shrink-0 items-center">
          {unread && <span className="size-1.5 rounded-full bg-brand" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex items-start gap-3">
            <span
              className={cn(
                'min-w-0 flex-1 text-[13px] leading-[19px] text-ink',
                unread && 'font-medium',
              )}
            >
              {unread && <span className="sr-only">안 읽음, </span>}
              {line.before}
              {line.verb && <b className={cn('font-bold', TONE_CLASS[line.tone])}>{line.verb}</b>}
              {line.after}
            </span>
            <time
              dateTime={view.createdAt}
              className="shrink-0 text-[11px] leading-[19px] text-ink-tertiary"
            >
              {formatNotificationTime(view.createdAt, now)}
            </time>
          </span>
          {line.detail && (
            // 길면 한 줄에서 …로 자른다. 전체는 마우스를 올리면 보인다
            <span
              title={line.detail}
              className="truncate border-l-2 border-[#d5dbe3] pl-2.5 text-xs leading-[18px] text-[#3b4350]"
            >
              {line.detail}
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

interface NotificationPanelProps {
  /** 팝업이 열린 시각. 이 시각을 기준으로 `5분 전`·오늘/어제를 정한다 */
  now: Date
  unreadCount: number
  /** 알림을 눌러 다른 화면으로 갈 때 팝업을 닫는다 */
  onClose: () => void
}

/**
 * 알림 팝업 내용 (피그마 '대시보드 수정 작업' · 알림 열림).
 *
 * 크기는 400×480으로 고정하고 가운데 목록만 스크롤한다. 처음에는 최근 20건만 받고,
 * 아래 "이전 알림 더 보기"를 누르면 다음 20건을 목록 끝에 이어 붙인다.
 * 알림을 누르면 그 건을 읽음으로 하고 보고서로 간다. 장애처럼 아직 화면이 없는 알림은 읽음만 한다.
 */
export function NotificationPanel({ now, unreadCount, onClose }: NotificationPanelProps) {
  const navigate = useNavigate()
  const list = useNotificationList(true)
  const readOne = useReadNotification()
  const readAll = useReadAllNotifications()

  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const groups = new Map<NotificationGroup, NotificationView[]>()
  for (const item of items) {
    const group = groupOf(item.createdAt, now)
    groups.set(group, [...(groups.get(group) ?? []), item])
  }

  function handleOpen(view: NotificationView, href: string | null) {
    if (!view.read) readOne.mutate(view.id)
    if (href) {
      onClose()
      void navigate(href)
    }
  }

  return (
    <div className="flex h-[480px] flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[#eef2f6] px-4 pt-3.5 pb-3">
        <h2 className="text-[15px] font-bold text-ink">알림</h2>
        {unreadCount > 0 && (
          <span className="text-xs font-medium text-brand">안 읽음 {unreadCount}</span>
        )}
        <button
          type="button"
          disabled={unreadCount === 0 || readAll.isPending}
          onClick={() => readAll.mutate()}
          className="ml-auto rounded-xs px-1 text-xs font-medium text-ink-secondary outline-none hover:text-ink focus-visible:ring-3 focus-visible:ring-ring/50 disabled:text-ink-tertiary disabled:hover:text-ink-tertiary"
        >
          모두 읽음
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {list.isPending ? (
          <p className="px-4 py-6 text-center text-[13px] text-ink-tertiary">불러오는 중…</p>
        ) : list.isError && items.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-state-bad">{list.error.message}</p>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-ink-tertiary">알림이 없어요</p>
        ) : (
          [...groups].map(([group, views]) => (
            <section key={group} aria-label={group}>
              <h3 className="px-4 pt-2.5 pb-1 text-[11px] font-medium text-ink-tertiary">
                {group}
              </h3>
              <ul>
                {views.map((view) => (
                  <NotificationItem key={view.id} view={view} now={now} onOpen={handleOpen} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      <div className="flex h-10 shrink-0 items-center justify-end border-t border-line px-4">
        {list.hasNextPage ? (
          <button
            type="button"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
            className="rounded-xs px-1 text-xs font-medium text-brand outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 disabled:text-ink-tertiary"
          >
            {list.isFetchingNextPage ? '불러오는 중…' : '이전 알림 더 보기'}
          </button>
        ) : (
          items.length > 0 && (
            <span className="text-[11px] text-ink-tertiary">알림을 모두 봤어요</span>
          )
        )}
      </div>
    </div>
  )
}
