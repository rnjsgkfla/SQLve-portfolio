import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { formatClock } from '@/api/liveSeries'
import type { ResponsePoint, ResponseTone } from '@/api/types'
import { Button } from '@/components/ui/button'
import { useOpenAnalysis } from '@/hooks/useOpenAnalysis'
import { cn } from '@/lib/utils'

import { NOT_ANALYZABLE, toQuerySource } from './queryAnalysis'

/*
 * 응답 시간 그래프의 쿼리별 점이 쓰는 색, 마우스를 올렸을 때 값, 눌렀을 때 요약.
 * 최근 1시간 보기와 실시간 5분 보기가 같이 쓴다.
 */

/** 요약 머리의 느린 정도 배지. 점 색과 같은 단계이고 평소 속도인 점에는 달지 않는다 */
const TONE_BADGE: Partial<Record<ResponseTone, { label: string; className: string }>> = {
  warn: { label: '평소 1.5배 이상', className: 'bg-result-warn-bg text-result-warn-text' },
  critical: { label: '평소 2.5배 이상', className: 'bg-result-bad-bg text-result-bad-text' },
}

/** 점을 그리는 가로 구간. 시각을 0~1 가로 위치로 바꾼다 */
export interface PointWindow {
  from: number
  to: number
  ratio: (at: number) => number
}

/**
 * 마우스를 올린 점의 값. 고르기 전에도 "이 점이 몇 ms인지"는 바로 보여야 한다.
 *
 * 브라우저 기본 툴팁(`<title>`)은 1초쯤 가만히 올려 둬야 떠서, 점을 훑어보는 데 쓸 수 없다.
 */
export function HoverLabel({
  point,
  window,
  top,
}: {
  point: ResponsePoint
  window: PointWindow
  top: number
}) {
  const ratio = window.ratio(Date.parse(point.at))
  const height = 1 - Math.min(point.ms / top, 1)
  /**
   * 점 위에 가운데를 맞춰 띄우되, 양 끝에서는 칸 밖으로 나가지 않게 안쪽으로 붙인다.
   * 가운데 맞춤(`-50%`)을 그대로 두면 왼쪽 끝 점의 라벨이 반쯤 잘린다.
   */
  const place =
    ratio > 0.85
      ? { right: `${(1 - ratio) * 100}%`, transform: 'translateY(-100%)' }
      : ratio < 0.15
        ? { left: `${ratio * 100}%`, transform: 'translateY(-100%)' }
        : { left: `${ratio * 100}%`, transform: 'translate(-50%, -100%)' }

  return (
    <p
      className="pointer-events-none absolute z-10 rounded-xs border border-result-line bg-white px-1.5 py-0.5 text-xs whitespace-nowrap shadow-popover"
      style={{ ...place, top: `calc(${height * 100}% - 10px)` }}
    >
      <span className="mr-1 border-r border-result-line pr-1.5 text-result-muted">
        {formatClock(Date.parse(point.at), false)}
      </span>{' '}
      <span className="font-mono font-semibold text-result-ink">{Math.round(point.ms)} ms</span>{' '}
      <span className="text-result-muted">{point.user}</span>
    </p>
  )
}

/** 고른 점의 쿼리 요약 */
export function SelectedSummary({
  point,
  window,
  top,
  onClose,
}: {
  point: ResponsePoint
  window: PointWindow
  top: number
  onClose: () => void
}) {
  const openAnalysis = useOpenAnalysis()
  const source = toQuerySource(point)
  const card = useRef<HTMLDivElement>(null)
  const at = Date.parse(point.at)
  // 고른 점이 요약의 세로 가운데에 오도록 잰 위치 (px). 재기 전에는 null
  const [offsetTop, setOffsetTop] = useState<number | null>(null)

  /**
   * 고른 점을 요약의 **세로 가운데**에 맞춘다. 위 모서리를 점에 맞추면 요약이 점 아래로만
   * 자라서, 정작 눌러 본 점이 창 바깥에 놓인 것처럼 보인다.
   *
   * 요약 높이는 쿼리 길이에 따라 달라지므로 그려 보고 잰다. 잰 뒤 칸 안으로 밀어 넣어
   * 위아래로 삐져나오지 않게 한다. `useLayoutEffect`라 화면에 그려지기 전에 자리가 잡힌다.
   */
  useLayoutEffect(() => {
    const element = card.current
    const pane = element?.offsetParent
    // 잴 수 없는 환경(레이아웃을 계산하지 않는 테스트 등)에서는 칸 위에 붙여 둔다
    if (!element || !(pane instanceof HTMLElement) || pane.clientHeight === 0) {
      setOffsetTop(0)
      return
    }
    const center = (1 - Math.min(point.ms / top, 1)) * pane.clientHeight
    const highest = Math.max(0, pane.clientHeight - element.offsetHeight)
    setOffsetTop(Math.min(Math.max(center - element.offsetHeight / 2, 0), highest))
  }, [point, top])

  /**
   * 요약 밖을 누르거나 Esc를 누르면 닫는다. ✕만으로 닫게 하면 작은 과녁을 다시 찾아야 한다.
   *
   * `click`이 아니라 `mousedown`으로 듣는다. 다른 점을 눌러 옮겨 갈 때 먼저 닫히고 그 점의
   * `click`이 이어서 열려, 한 번 눌러 바로 옮겨 간다.
   */
  useEffect(() => {
    function closeOutside(event: MouseEvent) {
      if (!card.current?.contains(event.target as Node)) onClose()
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [onClose])
  const ratio = window.ratio(at)
  // 오른쪽 끝 점은 요약이 칸 밖으로 나가므로 왼쪽에 붙인다
  const side =
    ratio > 0.5 ? { right: `${(1 - ratio) * 100 + 1}%` } : { left: `${ratio * 100 + 1}%` }

  return (
    <div
      ref={card}
      className="absolute z-20 w-64 rounded-md border border-result-line bg-white p-3 shadow-popover"
      style={{
        ...side,
        top: offsetTop ?? 0,
        // 재기 전 한 프레임 동안 엉뚱한 자리에 보이지 않게 감춘다
        visibility: offsetTop === null ? 'hidden' : undefined,
      }}
    >
      {/* 시각과 값. 가장 먼저 읽히게 크게 둔다 */}
      <div className="flex items-center gap-2">
        <span className="font-mono text-base leading-6 font-semibold whitespace-nowrap text-result-ink">
          {formatClock(at, false)} / {Math.round(point.ms)} ms
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="쿼리 요약 닫기"
          className="ml-auto shrink-0 rounded-xs p-0.5 text-result-muted transition-colors hover:bg-result-chip hover:text-result-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {/* 느린 정도(점 색과 같은 단계)와 누가 몇 번 실행했는지 */}
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-result-label">
        {TONE_BADGE[point.tone] && (
          <span
            className={cn(
              'rounded-xs px-1.5 py-px leading-4 font-semibold whitespace-nowrap',
              TONE_BADGE[point.tone]?.className,
            )}
          >
            {TONE_BADGE[point.tone]?.label}
          </span>
        )}
        <span>
          {point.user} / 이 1분에 {point.calls.toLocaleString('ko-KR')}회
        </span>
      </p>
      {/* SQL은 연한 코드 칸에 둔다. 여백은 바깥 칸이 갖고 안쪽 글자만 세 줄로 자른다 */}
      <div className="mt-2 rounded-sm border border-result-line bg-result-tint px-2 py-1.5">
        <p
          className="line-clamp-3 font-mono text-xs leading-5 break-all text-result-body"
          title={point.query}
        >
          {point.query}
        </p>
      </div>
      {/* 다음 할 일이라 오른쪽 끝에 둔다 */}
      <div className="mt-2.5 flex justify-end">
        {/* Top 3 분석 버튼과 같은 공통 버튼(brand-soft)과 크기다. 분석할 수 있는 기준도 같다 */}
        <Button
          type="button"
          variant="brand-soft"
          size="sm"
          disabled={source === null}
          title={source === null ? NOT_ANALYZABLE : undefined}
          onClick={() => source && openAnalysis(source)}
          className="rounded-sm text-xs font-medium active:not-aria-[haspopup]:translate-y-0 active:not-aria-[haspopup]:scale-[0.97]"
        >
          이 쿼리 분석
        </Button>
      </div>
    </div>
  )
}
