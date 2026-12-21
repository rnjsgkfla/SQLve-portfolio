import { Check, Clock, LoaderCircle } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'

import { Button } from '@/components/ui/button'
import { DialogOverlay, DialogPortal } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { usePipelineStages } from '@/hooks/usePipelineStages'
import type { AnalysisRun } from '@/hooks/useRunAnalysis'
import { cn } from '@/lib/utils'

import { formatClock, type ProgressRow, toProgressView } from './progressView'

/** 1초마다 바뀌는 지금 시각. 멈추면(`active`가 false) 마지막 값에 머문다 */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

/** 분석 중에 앱 안의 다른 화면으로 가려 할 때 묻는 말 */
export const LEAVE_CONFIRM = '분석이 진행 중이에요. 화면을 떠나면 결과를 받을 수 없어요. 떠날까요?'

/**
 * 분석이 도는 동안 화면을 떠나기 전에 한 번 묻는다. 화면을 떠나면 진행을 다시 이어 받을 수 없다
 * (서버의 분석은 계속되지만 이 화면은 결과를 받지 못한다).
 * - 새로고침, 탭 닫기: 브라우저 확인 창(`beforeunload`)
 * - 브라우저 뒤로 가기처럼 앱 안에서 다른 화면으로 가는 것: 라우터가 막고(`useBlocker`) 확인 창으로 묻는다.
 *   헤더는 딤이 덮어 메뉴로는 갈 수 없지만, 뒤로 가기는 딤과 상관없이 화면을 바꾼다
 */
function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [active])

  const blocker = useBlocker(active)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm(LEAVE_CONFIRM)) blocker.proceed()
    else blocker.reset()
  }, [blocker])
}

/** 상태를 읽는 말 (스크린리더) */
const STATE_TEXT: Record<ProgressRow['state'], string> = {
  waiting: '대기',
  running: '진행 중',
  done: '끝남',
  skipped: '건너뜀',
  failed: '실패',
}

/**
 * 느낌표. 글자 대신 끝이 둥근 선과 점으로 그린다 (글자는 끝이 각져 보이고, 그리는 동안 잘린 면이 보인다).
 * `animated`면 막대가 위에서 아래로 그려지고 점이 톡 찍힌다
 */
function ExclamationMark({ animated, className }: { animated?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" aria-hidden>
      <line
        x1="16"
        y1="7.5"
        x2="16"
        y2="17"
        pathLength={1}
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray="1 1"
        className={cn(animated && 'animate-fail-mark-line motion-reduce:animate-none')}
      />
      <circle
        cx="16"
        cy="24.5"
        r="3"
        fill="currentColor"
        className={cn(
          animated &&
            'origin-center animate-fail-mark-dot [transform-box:fill-box] motion-reduce:animate-none',
        )}
      />
    </svg>
  )
}

/**
 * 단계를 읽는 말. 걸린 시간은 끝났거나 도는 단계에만 붙인다. 실패나 건너뜀은 `time`에도 같은 말이
 * 들어 있어 두 번 읽히고, 실패 뒤 남은 단계는 "대기" 대신 "실행 안 함"으로 읽는다
 */
function stepLabel(row: ProgressRow) {
  const status = row.state === 'waiting' && row.time ? row.time : STATE_TEXT[row.state]
  const duration = (row.state === 'done' || row.state === 'running') && row.time
  return [row.label, status, duration].filter(Boolean).join(' ')
}

/** 단계 점. 끝남 ✓, 지금 단계는 링, 대기 번호, 건너뜀 –, 실패 ! (모두 끝이 둥근 모양) */
function Dot({ row, index }: { row: ProgressRow; index: number }) {
  const base =
    'relative z-10 flex size-[26px] items-center justify-center rounded-full text-xs font-semibold'
  switch (row.state) {
    case 'done':
      return (
        <span className={cn(base, 'bg-brand text-white')}>
          <Check className="size-3.5" strokeWidth={3} aria-hidden />
        </span>
      )
    case 'running':
      // 점 뒤로 연한 포인트 컬러 링이 퍼진다. 움직임을 줄인 설정이면 링을 그리지 않는다
      return (
        <span className="relative z-10 flex size-[26px]">
          <span
            aria-hidden
            className="absolute inset-0 animate-step-pulse rounded-full bg-brand motion-reduce:hidden"
          />
          <span className={cn(base, 'border-[6px] border-brand bg-white')} />
        </span>
      )
    case 'failed':
      return (
        <span className={cn(base, 'bg-result-bad text-white')}>
          <ExclamationMark className="size-4" />
        </span>
      )
    case 'skipped':
      return (
        <span
          className={cn(
            base,
            'border-2 border-dashed border-result-faint bg-white text-ink-tertiary',
          )}
        >
          –
        </span>
      )
    default:
      // 회색 원 위 번호는 흰 글자면 거의 안 보여(1.3:1) 진한 회색으로 둔다 (gray/600, 5.8:1)
      return <span className={cn(base, 'bg-line text-result-sub tabular-nums')}>{index + 1}</span>
  }
}

/**
 * 단계 점과 그 뒤를 잇는 진행 막대(Radix Progress). 막대는 첫 점부터 마지막 점까지 이어지고, 지금
 * 단계 점까지 채운다. 백엔드는 단계가 시작하고 끝났다는 이벤트만 주므로 단계 안의 퍼센트는 만들지
 * 않는다. 실패하면 마지막으로 끝난 단계에서 실패한 단계까지만 연한 빨강으로 칠한다.
 */
function Steps({ rows }: { rows: ProgressRow[] }) {
  const last = rows.length - 1
  const reached = rows.findLastIndex((row) => row.state !== 'waiting')
  const failed = rows[reached]?.state === 'failed'
  // 실패한 단계 바로 앞까지는 포인트 컬러로 채운다
  const filled = Math.max(0, failed ? reached - 1 : reached)
  const percent = (index: number) => (last > 0 ? (index / last) * 100 : 0)
  // 막대는 첫 점과 마지막 점의 가운데 사이에만 둔다 (칸 너비의 절반씩 안쪽)
  const inset = `${50 / rows.length}%`

  return (
    <div className="relative">
      <div className="absolute top-[11px] h-1" style={{ left: inset, right: inset }}>
        <Progress
          value={percent(filled)}
          aria-label="분석 단계 진행"
          getValueLabel={() => `${rows.length}단계 중 ${reached + 1}단계`}
          className="h-1 rounded-full bg-line"
          indicatorClassName="bg-brand duration-500 ease-out motion-reduce:transition-none"
        />
        {failed && reached > 0 && (
          <span
            aria-hidden
            className="absolute inset-y-0 bg-result-bad/40"
            style={{
              left: `${percent(reached - 1)}%`,
              width: `${percent(1)}%`,
            }}
          />
        )}
      </div>
      <ol
        aria-label="분석 단계"
        className="relative grid"
        style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}
      >
        {rows.map((row, index) => (
          <li
            key={row.stage}
            aria-current={row.state === 'running' ? 'step' : undefined}
            aria-label={stepLabel(row)}
            className="flex flex-col items-center gap-2.5 text-center"
          >
            <Dot row={row} index={index} />
            <span
              className={cn(
                'text-[13px] leading-[18px]',
                row.state === 'done' && 'text-result-sub',
                row.state === 'running' && 'font-bold text-brand',
                row.state === 'failed' && 'font-bold text-result-bad-text',
                row.state === 'waiting' && 'text-ink-tertiary',
                row.state === 'skipped' && 'text-ink-tertiary line-through decoration-result-faint',
              )}
            >
              {row.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

interface AnalysisProgressDialogProps {
  run: AnalysisRun
  open: boolean
  onCancel: () => void
  /** 실패한 뒤 입력 화면으로 돌아간다 */
  onEdit: () => void
  onRetry: () => void
  /** 실패한 뒤 돌아가는 버튼 이름 */
  editLabel?: string
}

/**
 * 분석 진행 창 (와이어프레임 v7, 딤 로딩). 분석이 도는 동안 화면 전체(헤더 포함)를 흐리게 덮고
 * 가운데에 지금 단계, 경과 시간, 단계 점을 보여 준다.
 *
 * 헤더까지 덮는 이유: 화면을 떠나면 진행을 다시 이어 받을 수 없어서(`useRunAnalysis`), 기다리는
 * 동안 다른 메뉴로 가지 않게 한다. 브라우저 뒤로 가기와 새로고침은 `useLeaveWarning`이 묻는다. 바깥 누르기와 Esc로는 닫히지 않고 버튼으로만 끝낸다.
 * 실측처럼 한 단계가 몇 분 걸려도 멈춘 것처럼 보이지 않게, 위 아이콘이 돌고 경과 시간이 올라간다.
 */
export function AnalysisProgressDialog({
  run,
  open,
  onCancel,
  onEdit,
  onRetry,
  editLabel = 'SQL 수정',
}: AnalysisProgressDialogProps) {
  const stages = usePipelineStages()
  const running = run.failure === null
  const now = useNow(open && running)
  const view = toProgressView(run, stages, now)
  useLeaveWarning(open && running)
  const keepOpen = (event: Event) => event.preventDefault()
  const contentRef = useRef<HTMLDivElement>(null)
  // 열릴 때 첫 버튼(분석 취소)이 아니라 창에 포커스를 둔다. 버튼에 포커스 테두리가 생기면 누르라는
  // 뜻으로 읽힌다. 스크린리더는 창 제목부터 읽고, Tab 한 번이면 버튼으로 간다
  const focusContent = (event: Event) => {
    event.preventDefault()
    contentRef.current?.focus()
  }
  const button = 'h-13 flex-1 rounded-sm text-[15px]'

  return (
    <DialogPrimitive.Root open={open}>
      <DialogPortal>
        <DialogOverlay className="bg-ink/45 supports-backdrop-filter:backdrop-blur-none" />
        <DialogPrimitive.Content
          ref={contentRef}
          tabIndex={-1}
          onOpenAutoFocus={focusContent}
          onEscapeKeyDown={keepOpen}
          onPointerDownOutside={keepOpen}
          onInteractOutside={keepOpen}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100svh-2rem)] w-[720px] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-lg bg-white shadow-modal outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95"
        >
          <div className="flex flex-col items-center px-12 pt-12 pb-8 text-center">
            {running ? (
              <span className="flex size-16 items-center justify-center rounded-full bg-brand-subtle">
                <LoaderCircle
                  className="size-8 animate-spin text-brand motion-reduce:animate-none"
                  strokeWidth={2.5}
                  aria-hidden
                />
              </span>
            ) : (
              // 원이 톡 튀어나와 흔들리고, 그 사이 느낌표가 위에서 아래로 그려진다
              <span
                aria-hidden
                className="flex size-16 animate-fail-alert items-center justify-center rounded-full bg-result-bad text-white motion-reduce:animate-none"
              >
                <ExclamationMark animated className="size-8" />
              </span>
            )}

            <div role="status" className="mt-6 flex flex-col gap-2.5">
              <DialogPrimitive.Title className="text-[26px] leading-9 font-bold text-ink">
                {view.title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description
                className={cn(
                  'text-[15px] leading-6',
                  view.tone === 'warn' ? 'text-state-warn' : 'text-ink-secondary',
                )}
              >
                {view.description}
              </DialogPrimitive.Description>
            </div>

            <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-input-panel px-3 py-1.5 text-[13px] font-medium text-ink-secondary">
              <Clock className="size-3.5" aria-hidden />
              경과
              <span className="font-mono text-ink tabular-nums">{formatClock(view.elapsed)}</span>
            </span>

            <div className="mt-8 w-full">
              <Steps rows={view.rows} />
            </div>
          </div>

          <div className="flex flex-col gap-3 px-12 pb-9">
            {!running && (
              <p className="text-center text-[13px] text-ink-tertiary">
                ※ 다시 시도하면 처음부터 새로 분석해요
              </p>
            )}
            <div className="flex gap-2.5">
              {running ? (
                <Button
                  variant="outline"
                  className={button}
                  disabled={run.cancelling}
                  onClick={onCancel}
                >
                  분석 취소
                </Button>
              ) : (
                <>
                  <Button variant="outline" className={button} onClick={onEdit}>
                    {editLabel}
                  </Button>
                  <Button className={button} onClick={onRetry}>
                    다시 시도
                  </Button>
                </>
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </DialogPrimitive.Root>
  )
}
