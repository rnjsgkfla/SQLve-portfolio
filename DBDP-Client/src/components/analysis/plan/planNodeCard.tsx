import { cn } from '@/lib/utils'

export type PlanNodeTone = 'bad' | 'warn' | 'base'

type PlanNodeCardProps = {
  type: string
  target?: string | null
  /** 아래 칸 둘째 줄: `자체 시간 / 비중` 또는 `비용 비중`. 없으면 줄을 그리지 않는다 */
  metric?: string
  tone: PlanNodeTone
  title?: string
  className?: string
}

/**
 * 실행계획 노드 카드의 모양 (와이어프레임 v7). 분석 화면의 실행계획 트리, 서비스 소개 페이지, 로그인 화면 배경이 함께 쓴다.
 * 위 칸은 노드 종류, 아래 칸은 대상 테이블과 수치다. 병목은 빨강, 주의는 주황으로 칠한다.
 */
export function PlanNodeCard({ type, target, metric, tone, title, className }: PlanNodeCardProps) {
  const bad = tone === 'bad'
  const warn = tone === 'warn'
  return (
    <div
      title={title}
      className={cn(
        'flex size-full flex-col overflow-hidden rounded-sm bg-white shadow-xs',
        bad && 'border-[1.5px] border-result-bad',
        warn && 'border-[1.5px] border-result-warn',
        !bad && !warn && 'border border-[#d5dae0]',
        className,
      )}
    >
      <div
        className={cn(
          'truncate px-2.5 py-[7px] text-xs font-semibold text-result-ink',
          bad ? 'bg-result-bad-bg' : warn ? 'bg-result-warn-bg' : 'bg-[#f6f7f9]',
        )}
      >
        {type}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 px-2.5 pt-2 pb-2.5 text-[11px]">
        <span className={cn('truncate font-mono', bad ? 'text-result-sub' : 'text-result-muted')}>
          {target ? `on ${target}` : '\u00a0'}
        </span>
        {metric !== undefined && (
          <span
            className={cn(
              'truncate',
              bad
                ? 'font-semibold text-result-bad'
                : warn
                  ? 'font-medium text-result-warn-text'
                  : 'font-medium text-result-label',
            )}
          >
            {metric}
          </span>
        )}
      </div>
    </div>
  )
}
