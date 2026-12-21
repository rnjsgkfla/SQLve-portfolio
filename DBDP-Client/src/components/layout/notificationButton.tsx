import { useState } from 'react'

import bellIcon from '@/assets/icons/bell.svg'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useUnreadNotificationCount } from '@/hooks/useNotifications'
import { cn } from '@/lib/utils'

import { NotificationPanel } from './notificationPanel'
import { badgeText } from './notificationText'

/**
 * 헤더 알림 버튼(#101). 안 읽은 알림 수를 빨간 배지로 보여 주고, 누르면 알림 팝업이 열린다.
 * 로그인한 사람의 알림만 오므로 역할(개발자·DBA)에 따라 목록이 저절로 달라진다.
 */
export function NotificationButton() {
  const { data: user } = useCurrentUser()
  const unread = useUnreadNotificationCount(Boolean(user))
  const unreadCount = unread.data ?? 0
  const [open, setOpen] = useState(false)
  // 팝업을 연 시각. 열려 있는 동안 `5분 전`이 흔들리지 않게 이 시각으로 센다
  const [openedAt, setOpenedAt] = useState(() => new Date())

  function handleOpenChange(next: boolean) {
    if (next) setOpenedAt(new Date())
    setOpen(next)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        {/* 헤더의 다른 누르는 자리(36px)와 높이를 맞춘다 (icon-sm 28px → 36px, 아이콘 20px) */}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={unreadCount > 0 ? `알림, 안 읽음 ${unreadCount}개` : '알림'}
          className={cn('relative size-9 hover:bg-result-chip', open && 'bg-result-chip')}
        >
          <img src={bellIcon} alt="" width={20} height={20} />
          {unreadCount > 0 && (
            <span
              aria-hidden
              className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-state-bad px-1 font-mono text-[10px] leading-none font-bold text-white ring-[1.5px] ring-background"
            >
              {badgeText(unreadCount)}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        aria-label="알림"
        className="w-[400px] overflow-hidden rounded-md border-[#d5dbe3] bg-background p-0 shadow-popover"
      >
        <NotificationPanel
          now={openedAt}
          unreadCount={unreadCount}
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
