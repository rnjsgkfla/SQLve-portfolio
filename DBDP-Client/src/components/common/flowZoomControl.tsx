import { useReactFlow, useViewport, type FitViewOptions } from '@xyflow/react'
import { Minus, Plus } from 'lucide-react'

import { cn } from '@/lib/utils'

interface FlowZoomControlProps {
  /** 전체 맞춤 배율. 이 배율이면 축소 버튼을 막는다(더 줄여 봐야 글자만 작아진다). 모르면 null */
  fitZoom: number | null
  /** 가운데 배율 버튼을 눌렀을 때 맞추는 방법 (여백, 최대 배율) */
  fitOptions: FitViewOptions
  /** 버튼으로 확대, 축소, 전체 맞춤할 때 미끄러지듯 바뀌는 시간 (ms). 없으면 바로 바뀐다 */
  duration?: number
  /**
   * 배율 버튼을 눌렀을 때 할 일. 없으면 `fitOptions`로 모든 노드에 맞춘다(실행계획 트리).
   * ERD 맵은 테이블을 고른 채로 지금 보이는 테이블에만 맞추려고 따로 준다(#207)
   */
  onFit?: () => void
  /** 배율 옆 괄호 문구와 버튼 이름. 누르면 하는 일과 같게 적는다 */
  fitLabel?: string
}

/**
 * React Flow 화면의 확대기: 축소 / 배율(누르면 맞춤, 기본 문구 `전체 맞춤`) / 확대.
 * 실행계획 트리와 ERD 맵이 같이 쓴다. `ReactFlow` 안(`ReactFlowProvider` 아래)에 둬야 한다.
 */
export function FlowZoomControl({
  fitZoom,
  fitOptions,
  duration,
  onFit,
  fitLabel = '전체 맞춤',
}: FlowZoomControlProps) {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const { zoom } = useViewport()
  const atMinZoom = fitZoom !== null && zoom <= fitZoom + 0.005
  const options = duration ? { duration } : undefined
  const buttonClass =
    'flex h-8 items-center justify-center px-2.5 text-xs text-result-body hover:text-result-ink disabled:text-result-muted'

  return (
    <div className="flex items-center rounded-sm border border-result-line bg-white">
      <button
        type="button"
        className={cn(buttonClass, 'w-8')}
        onClick={() => void zoomOut(options)}
        disabled={atMinZoom}
        aria-label="축소"
      >
        <Minus className="size-3" aria-hidden />
      </button>
      <button
        type="button"
        className={cn(buttonClass, 'gap-1')}
        onClick={onFit ?? (() => void fitView({ ...fitOptions, ...options }))}
        aria-label={fitLabel}
      >
        {/* 숫자만 고정폭 글꼴. 한글까지 고정폭으로 쓰면 글자 사이가 벌어져 보인다 */}
        <span className="font-mono tabular-nums">{Math.round(zoom * 100)}%</span>({fitLabel})
      </button>
      <button
        type="button"
        className={cn(buttonClass, 'w-8')}
        onClick={() => void zoomIn(options)}
        aria-label="확대"
      >
        <Plus className="size-3" aria-hidden />
      </button>
    </div>
  )
}
