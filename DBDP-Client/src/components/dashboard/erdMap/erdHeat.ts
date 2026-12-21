import type { ErdTable } from '@/api/types'
import { SLOW_BORDER, SLOW_FILL } from '@/components/dashboard/slowPalette'

/**
 * 테이블 색 단계. 전체 슬로우 시간 중 이 테이블의 몫으로 나눈다. 색이 진할수록 슬로우 쿼리에
 * 많이 걸린다. 단계를 나누는 기준은 DB 지도의 `levelOf`와 같다.
 */
export type HeatTier = 'none' | 'low' | 'mid' | 'high'

export function heatTier(table: Pick<ErdTable, 'slowTimeShare' | 'slowQueries'>): HeatTier {
  if (table.slowTimeShare >= 0.5) return 'high'
  if (table.slowTimeShare >= 0.1) return 'mid'
  // 몫은 0에 가까워도 슬로우 쿼리에 걸렸으면 "있음"
  if (table.slowTimeShare > 0 || table.slowQueries > 0) return 'low'
  return 'none'
}

/** 칠은 DB 지도와 **같은 값**을 쓴다(`slowPalette.ts`). 두 화면을 오가며 같은 지표를 본다 */
export const HEAT_STYLE: Record<
  HeatTier,
  { background: string; borderColor: string; label: string }
> = {
  none: { background: SLOW_FILL.none, borderColor: SLOW_BORDER.none, label: '0%' },
  low: { background: SLOW_FILL.low, borderColor: SLOW_BORDER.low, label: '10% 미만' },
  mid: { background: SLOW_FILL.mid, borderColor: SLOW_BORDER.mid, label: '10~50%' },
  high: { background: SLOW_FILL.high, borderColor: SLOW_BORDER.high, label: '50% 이상' },
}

/**
 * 고른 테이블을 두르는 테두리 색. 서비스 포인트 컬러(`--brand`, #193)와 같은 색이라,
 * [이 쿼리 분석] 같은 버튼과 같은 색으로 "지금 고른 것"으로 읽힌다.
 *
 * CSS 변수(`var(--color-brand)`) 대신 값을 적어 둔다. 내비게이터 미니맵이 이 색을 SVG 칠
 * 색으로도 쓰는데, 거기서는 변수를 못 읽는 경우가 있다. **포인트 컬러를 바꾸면 이 값도 함께 바꾼다.**
 */
export const SELECTED_RING = '#336791'

/** 고른 테이블 테두리 굵기 (px). 테이블 자체 테두리(1~2px)보다 먼저 눈에 들어오게 둔다 */
export const SELECTED_RING_WIDTH = 3

/**
 * 실제로 락이 걸린 테이블인지 (락을 쥐었거나 다른 세션 차단 중).
 * 백엔드가 락이 없는 테이블에도 `{ held: 0, blocking: false }`를 줄 수 있어서, 필드가 있는지가 아니라 값으로 본다.
 */
export function hasActiveLock(table: Pick<ErdTable, 'locks'>) {
  return (table.locks?.held ?? 0) > 0 || table.locks?.blocking === true
}
