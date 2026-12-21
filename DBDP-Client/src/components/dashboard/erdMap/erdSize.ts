/** 테이블 상자 크기. 배치(`erdLayout`)와 선 경로(`erdRoute`)가 함께 쓴다 */
export const TABLE_NODE_WIDTH = 190
export const TABLE_NODE_HEIGHT = 48

/** 테이블 위치 (왼쪽 위 좌표) */
export type ErdPositions = Record<string, { x: number; y: number }>

/**
 * 테이블마다 펼쳤을 때 높이 (테이블 상자 + 컬럼 목록). `erdColumns.nodeHeights`가 만든다.
 *
 * 컬럼을 펼친 테이블만 이 높이로 자리를 잡는다. 1·2차는 상자 높이(48px)로 잡고, 3차까지
 * 확대하면 같은 열 수로 다시 잡아 펼친 컬럼만큼 위아래로 벌어진다(`erdBottleneckMap`).
 */
export type NodeHeights = Record<string, number>

/** 그 테이블의 전체 높이. 모르면 테이블 상자 높이 (컬럼을 못 받았거나 스키마를 수집하지 않음) */
export function heightOf(heights: NodeHeights | undefined, id: string) {
  return heights?.[id] ?? TABLE_NODE_HEIGHT
}
