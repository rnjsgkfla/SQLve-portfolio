import { useHealth } from '@/hooks/useHealth'
import { cn } from '@/lib/utils'

/** 백엔드·DB 연결 상태 표시 (GET /api/health) */
export function HealthBadge() {
  const { data, isPending, isError } = useHealth()

  const label = isPending
    ? '확인 중'
    : isError
      ? '서버 연결 실패'
      : data.status === 'UP'
        ? '연결됨'
        : 'DB 연결 문제'
  const ok = !isPending && !isError && data.status === 'UP'

  return (
    <span
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
      title={data ? `앱 DB ${data.appDb} · 대상 DB ${data.targetDb}` : undefined}
    >
      <span
        className={cn(
          'size-2 rounded-full',
          isPending ? 'bg-muted-foreground/40' : ok ? 'bg-emerald-500' : 'bg-destructive',
        )}
      />
      {label}
    </span>
  )
}
