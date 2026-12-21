import { WandIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { hasIntent } from '@/stores/sqlDraftStore'

import { INPUT_BOX } from './inputStyles'

interface SqlSidePanelProps {
  intent: string
  onIntentChange: (intent: string) => void
  /** 서버가 작성 의도를 거절한 이유 (400 `VALIDATION_FAILED`, DBDP-Server#234). 없으면 null */
  intentError?: string | null
  onCheck: () => void
  onRun: () => void
  /** 분석 요청을 기다리는 중 */
  isRunning?: boolean
  /** SQL이 비어 있으면 문법 검사를 막는다 */
  isEmpty: boolean
  /** 분석이 도는 동안은 고칠 수 없다 */
  disabled?: boolean
  /** 가져온 쿼리(`sqlRef`)는 서버가 가진 문장으로 분석해 화면에서 문법 검사를 하지 않는다 */
  fromRef?: boolean
}

/**
 * SQL 입력 화면 오른쪽 기둥 (와이어프레임 v7): 의도 작성, 문법 검사, 분석 실행.
 *
 * 분석 실행은 SQL과 의도가 모두 채워지면 열린다(직접 쓴 SQL, 불러온 SQL, 가져온 쿼리 모두). 누르면 `⌘ ↵`처럼
 * 문법 검사를 먼저 돌리고, 통과해야 실행한다. 오류가 있으면 실행하지 않고 그 줄에 밑줄을 긋는다.
 * 가져온 쿼리는 화면에서 검사하지 않으니 바로 실행한다.
 * 분석이 도는 동안은 화면을 덮는 진행 창(`AnalysisProgressDialog`)이 이 기둥을 가린다.
 */
export function SqlSidePanel({
  intent,
  onIntentChange,
  intentError = null,
  onCheck,
  onRun,
  isRunning = false,
  isEmpty,
  disabled = false,
  fromRef = false,
}: SqlSidePanelProps) {
  const intentMissing = !hasIntent(intent)
  const runDisabled = isEmpty || intentMissing || isRunning

  return (
    <div className="flex h-full min-h-0 flex-col gap-8 overflow-y-auto px-5 py-6">
      {/*
       * 의도는 사용자가 직접 적는다. 같은 SQL이라도 "집계를 빠르게"인지 "락을 줄이기"인지에 따라
       * 받고 싶은 답이 다르다. 분석 요청의 `intent`(개선 방향, DBDP-Server#163)로 보내 AI가 판단 근거로 쓴다.
       * 의도 없이는 AI가 무엇을 기준으로 볼지 정할 수 없어 필수로 받는다(#201, #202).
       */}
      <label className="flex flex-col gap-2 pt-2">
        {/* 필수 표시는 서비스 등록 창의 입력란(`ConnectionField`)과 같은 빨간 * */}
        <span className="flex items-center gap-1 text-base font-bold tracking-[-0.02em] text-result-ink">
          의도
          <span className="text-destructive" aria-hidden>
            *
          </span>
        </span>
        <textarea
          value={intent}
          onChange={(event) => onIntentChange(event.target.value)}
          placeholder={
            '이 쿼리로 무엇을 하려는지 적어 주세요\n예) 피크 시간에도 1초 안에, 결과는 그대로'
          }
          maxLength={500}
          required
          aria-required
          aria-invalid={Boolean(intentError)}
          aria-describedby={
            intentError ? 'intent-error' : intentMissing && !isEmpty ? 'intent-hint' : undefined
          }
          readOnly={disabled}
          className={cn(
            INPUT_BOX,
            'h-40 resize-none px-3.5 py-3 text-sm leading-5 text-ink placeholder:text-ink-tertiary read-only:bg-muted/40',
            intentError && 'border-destructive focus-visible:border-destructive',
          )}
        />
        {intentError && (
          <span id="intent-error" role="alert" className="text-[13px] text-destructive">
            {intentError}
          </span>
        )}
      </label>

      <div className="flex flex-col items-center gap-2">
        <Button
          variant="outline"
          onClick={onCheck}
          disabled={isEmpty || disabled || fromRef}
          className="h-11 w-full gap-1.5 rounded-sm border-input-outline bg-white pr-4 pl-3.5 text-base font-bold text-result-body"
        >
          <WandIcon className="size-3.5" strokeWidth={2.5} aria-hidden />
          문법 검사
        </Button>
        <Button
          size="xl"
          onClick={onRun}
          disabled={runDisabled}
          className="w-full rounded-sm bg-result-body pr-4 pl-4.5 font-bold text-white hover:bg-result-ink disabled:bg-line disabled:text-result-muted disabled:opacity-100"
        >
          {isRunning ? '분석 중…' : '분석 실행'}
        </Button>
        {/* SQL은 채웠는데 의도가 비어 버튼이 막힌 경우만 이유를 알린다 */}
        {intentMissing && !isEmpty && !isRunning && (
          <p id="intent-hint" className="text-xs text-result-label">
            의도를 적으면 분석할 수 있어요
          </p>
        )}
      </div>
    </div>
  )
}
