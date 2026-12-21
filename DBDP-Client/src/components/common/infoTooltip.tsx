import { Info } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface InfoTooltipProps {
  /** 스크린리더가 읽을 버튼 이름 (예: `대시보드 설명`) */
  label: string
  /** 상자 안에 보여 줄 내용 */
  children: ReactNode
  /** ⓘ 아이콘 크기 (기본 md = 18px 아이콘, sm = 14px) */
  size?: 'sm' | 'md'
  /**
   * 설명 상자를 아이콘의 어느 쪽에 맞출지. 화면 왼쪽 끝 아이콘은 가운데 맞춤이면 상자가 화면 끝에
   * 밀려 붙어 아이콘과 멀어져서 `start`로 둔다(ERD 맵, #207)
   */
  align?: 'start' | 'center' | 'end'
  className?: string
  /** 설명 상자 모양을 바꿀 때 (예: 표처럼 줄을 맞춘 내용) */
  contentClassName?: string
}

/**
 * ⓘ 설명 버튼. 마우스를 올리거나, 키보드로 가거나, 눌러도 설명이 뜬다.
 *
 * 전에는 브라우저 기본 툴팁(`title`)을 썼는데 1초쯤 가만히 올려 둬야 뜨고, 눌러도 아무 일이
 * 없어서 "안 뜬다"로 보였다. 설명이 길어도 상자 밖으로 나가지 않게 너비를 제한하고 줄을 바꾼다.
 *
 * `TooltipProvider`는 여기서 함께 둔다. 쓰는 쪽이 앱 위쪽에 provider를 두는 걸 잊어도 되고,
 * 겹쳐도 문제가 없다.
 */
export function InfoTooltip({
  label,
  children,
  size = 'md',
  className,
  contentClassName,
  align,
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false)

  return (
    <TooltipProvider delayDuration={100}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          type="button"
          aria-label={label}
          // 누르면 그대로 열어 둔다 (마우스를 올리기 어려운 환경, 터치)
          onClick={() => setOpen(true)}
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded-xs text-ink-tertiary outline-none hover:bg-surface-selected hover:text-ink-secondary focus-visible:ring-3 focus-visible:ring-ring/50',
            size === 'sm' ? 'size-5' : 'size-7',
            className,
          )}
        >
          <Info className={size === 'sm' ? 'size-3.5' : 'size-4.5'} aria-hidden />
        </TooltipTrigger>
        {/* 여러 줄 설명이라 왼쪽 맞춤으로 둔다. 낱말 단위 줄바꿈은 공통 TooltipContent가 한다 */}
        <TooltipContent
          sideOffset={6}
          align={align}
          collisionPadding={12}
          className={cn(
            // 설명 창은 gray/700(result-body) 바탕. 꼬리(rotate-45 화살표)도 같은 색으로 맞춘다
            'block max-w-xs bg-result-body text-left text-[13px] leading-6 [&_svg.rotate-45]:bg-result-body [&_svg.rotate-45]:fill-result-body',
            contentClassName,
          )}
        >
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
