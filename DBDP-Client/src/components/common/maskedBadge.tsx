import { useState } from 'react'

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * SQL의 상수를 가렸다는 표시. `'?'`만 보이면 오류처럼 보이므로 가린 SQL을 보여 주는 곳에 함께 둔다.
 * 마우스를 올리거나 눌러서 이유를 볼 수 있다.
 */
export function MaskedBadge() {
  const [open, setOpen] = useState(false)

  return (
    <TooltipProvider delayDuration={100}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          type="button"
          onClick={() => setOpen(true)}
          className="shrink-0 rounded-xs bg-surface-selected px-1.5 text-[11px] leading-4.5 font-normal text-ink-secondary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          값 가림
        </TooltipTrigger>
        <TooltipContent sideOffset={6} className="block text-left text-[13px] leading-6">
          고객 데이터 보호를 위해 상수 값을 가렸습니다. 분석은 서버에 있는 원문으로 합니다.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
