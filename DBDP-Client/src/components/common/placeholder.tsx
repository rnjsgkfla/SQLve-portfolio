import { cn } from '@/lib/utils'

interface PlaceholderProps {
  /** 와이어프레임의 영역 이름 */
  name: string
  className?: string
}

/** 컴포넌트 구현 전 자리 표시용. 컴포넌트를 구현하면 이 호출을 지운다. */
export function Placeholder({ name, className }: PlaceholderProps) {
  return (
    <div
      className={cn(
        'flex h-full min-h-20 items-center justify-center rounded-md border border-dashed p-4 text-sm text-muted-foreground',
        className,
      )}
    >
      {name}
    </div>
  )
}
