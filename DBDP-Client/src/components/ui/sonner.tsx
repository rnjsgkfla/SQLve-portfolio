import { Toaster as Sonner, type ToasterProps } from 'sonner'
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  TriangleAlertIcon,
} from 'lucide-react'

// shadcn/ui 기본 파일에서 바꾼 점
// - 다크 모드 전환이 없어 next-themes 대신 light 테마로 고정
// - 아이콘과 색을 와이어프레임 v5 토스트에 맞춤 (성공: 채운 원 + 체크, 오류: 빨간 테두리)
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4 fill-state-good text-white" />,
        info: <InfoIcon className="size-4 text-muted-foreground" />,
        warning: <TriangleAlertIcon className="size-4 text-amber-600" />,
        error: <CircleAlertIcon className="size-4 fill-red-600 text-white" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': '6px',
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: 'cn-toast items-start! gap-2.5! shadow-popover!',
          title: 'text-[13px] font-medium',
          description: 'text-xs text-muted-foreground!',
          icon: 'mt-px',
          error: 'border-red-200!',
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
